/**
 * The Browser pane's two ways of pointing at its page: picking an element of it, and drawing on a
 * picture of it. Both end as a picture in the conversation's message.
 */
import { type RefObject, useEffect, useState } from 'react'
import type { BrowserPaneRequest, BrowserTabView } from '../shared/browser-pane.js'
import { pagePictureContext } from '../shared/page-context.js'
import { pagePointChord } from '../shared/pane-keys.js'
import type { AttachmentInput } from '../shared/protocol.js'
import { useCommandShortcuts } from './command-shortcuts-context.js'
import { MousePointerIcon, PencilIcon } from './icons.js'
import { ImageAnnotator } from './image-annotator.js'
import { Button } from './ui/button.js'

const MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
const PICK_KEYS = MAC ? '⇧⌘S' : 'Ctrl+Shift+S'
const DRAW_KEYS = MAC ? '⇧⌘X' : 'Ctrl+Shift+X'

/** The picture of a page that waits to be drawn on. */
export interface PageDrawing {
	sessionId: string
	name: string
	bytes: Uint8Array
}

/** Whether this pane is the one the keyboard commands are for, among conversations side by side. */
function inFront(node: Element | null): boolean {
	return node?.closest('[data-workspace-group]')?.getAttribute('data-focused') !== 'false'
}

/** The two buttons in the bar, and their keys. */
export function PagePointButtons({
	tab,
	picking,
	act,
	within,
}: {
	tab: BrowserTabView | undefined
	picking: boolean
	act: ((request: BrowserPaneRequest) => void) | undefined
	/** Something of this pane, to tell it from another pane's. */
	within: RefObject<Element | null>
}) {
	// A page that is not there has nothing to point at.
	const usable = Boolean(act && tab && !tab.dormant && !tab.error && tab.address)
	const shortcuts = useCommandShortcuts()
	useEffect(() => {
		if (!act) return
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented) return
			const target = event.target instanceof Element ? event.target : null
			// A terminal's keys are its own, and so is Escape in the address or find field.
			if (target?.closest('.xterm')) return
			if (picking && event.key === 'Escape' && target?.localName !== 'input') {
				// The window's own Escape would answer a waiting question or stop the reply.
				event.preventDefault()
				event.stopPropagation()
				act({ kind: 'pick', on: false })
				return
			}
			const chord = usable ? pagePointChord(event, MAC, shortcuts) : undefined
			if (!chord || event.repeat || !inFront(within.current)) return
			if (document.querySelector('[role="dialog"]')) return
			event.preventDefault()
			event.stopPropagation()
			act(chord === 'pick' ? { kind: 'pick', on: !picking } : { kind: 'page-picture' })
		}
		window.addEventListener('keydown', onKey, true)
		return () => window.removeEventListener('keydown', onKey, true)
	}, [act, picking, shortcuts, usable, within])
	return (
		<>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost-muted"
				aria-label={picking ? 'Stop selecting' : 'Select element'}
				aria-pressed={picking}
				title={picking ? 'Stop selecting (Esc)' : `Select an element to send (${PICK_KEYS})`}
				data-page-pick
				disabled={!usable}
				onClick={() => act?.({ kind: 'pick', on: !picking })}
			>
				<MousePointerIcon aria-hidden="true" />
			</Button>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost-muted"
				aria-label="Draw on the page"
				title={`Draw on a picture of the page (${DRAW_KEYS})`}
				data-page-draw
				disabled={!usable}
				onClick={() => act?.({ kind: 'page-picture' })}
			>
				<PencilIcon aria-hidden="true" />
			</Button>
		</>
	)
}

function dataUrl(bytes: Uint8Array): string {
	let binary = ''
	for (let at = 0; at < bytes.length; at += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
	return `data:image/png;base64,${btoa(binary)}`
}

/** The marks surface over a picture of the page; what comes out of it goes to the message. */
export function PageDrawingSurface({
	drawing,
	onAdd,
	onClose,
}: {
	drawing: PageDrawing
	/** Rejects when the message did not take it; the marks stay on screen then. */
	onAdd: (sessionId: string, image: AttachmentInput) => Promise<void>
	onClose: () => void
}) {
	const [url] = useState(() => dataUrl(drawing.bytes))
	return (
		<ImageAnnotator
			name={drawing.name}
			url={url}
			saveLabel="Add to message"
			// A picture of the page is worth sending as it is.
			saveUnmarked
			onSave={async (file, notes, marked) => {
				await onAdd(drawing.sessionId, {
					name: marked ? 'page-annotation.png' : 'page-screenshot.png',
					bytes: marked ? new Uint8Array(await file.arrayBuffer()) : drawing.bytes,
					context: pagePictureContext(marked),
					...(notes ? { notes } : {}),
				})
			}}
			onClose={onClose}
		/>
	)
}
