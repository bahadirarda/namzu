/**
 * What the person opened or shut stays as they left it while the reply goes on, when the turn ends
 * and after the conversation was away. The transcript is drawn into a page of plain objects; a press
 * on a fold is the fold's own open-change call.
 */
import { type ReactNode, act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { Transcript } from './transcript.js'
import type { WorkDisclosureChoices } from './workspace-presentation.js'

/** The folds on screen, by what each one holds. */
const folds = vi.hoisted(() => new Map<string, { open: boolean; press: (open: boolean) => void }>())
vi.mock('./ui/collapsible.js', async () => {
	const { createElement, useId, useLayoutEffect } = await import('react')
	return {
		Collapsible: ({
			open,
			onOpenChange,
			children,
			className,
			...rest
		}: {
			open: boolean
			onOpenChange: (open: boolean) => void
			children: ReactNode
			className?: string
			'data-tool-call-id'?: string
		}) => {
			const id = useId()
			const call = rest['data-tool-call-id']
			const name = call ?? (className === 'turn-activity' ? 'work' : `group:${id}`)
			// Set after the commit: a row that moved into a group unmounts its old place first.
			useLayoutEffect(() => {
				folds.set(name, { open, press: onOpenChange })
				return () => void folds.delete(name)
			})
			return createElement('div', {}, children)
		},
		CollapsibleTrigger: ({ children }: { children: ReactNode }) =>
			createElement('button', {}, children),
		CollapsiblePanel: ({ children }: { children: ReactNode }) => createElement('div', {}, children),
	}
})
vi.mock('./ui/tooltip.js', () => ({
	Tooltip: ({ children }: { children: ReactNode }) => children,
	TooltipTrigger: ({ children }: { children: ReactNode }) => children ?? null,
	TooltipPopup: () => null,
}))
vi.mock('./transcript-motion.js', async (original) => ({
	...(await original<typeof import('./transcript-motion.js')>()),
	useTranscriptEntryMotion: () => {},
}))
vi.mock('./chat-code.js', async (original) => ({
	...(await original<typeof import('./chat-code.js')>()),
	useHighlightedCode: () => null,
}))
// The words of a message and the copy buttons measure the page; neither is what is held here.
vi.mock('./person-text.js', () => ({ PersonText: () => null }))
vi.mock('./copy-button.js', () => ({ CopyButton: () => null }))
vi.mock('./message-rows.js', () => ({ useMessageRows: () => {} }))

class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	attributes = new Map<string, string>()
	style = { setProperty() {}, removeProperty() {} }
	nodeValue = ''
	scrollTop = 0
	scrollHeight = 0
	clientHeight = 0
	nodeName: string
	tagName: string
	constructor(
		tag: string,
		readonly ownerDocument: unknown,
		readonly nodeType = 1,
	) {
		this.tagName = this.nodeName = tag.toUpperCase()
	}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	get firstElementChild(): MemoryNode | null {
		return this.childNodes.find((child) => child.nodeType === 1) ?? null
	}
	get textContent(): string {
		return this.childNodes.length
			? this.childNodes.map((child) => child.textContent).join('')
			: this.nodeValue
	}
	set textContent(value: string) {
		this.childNodes = []
		this.nodeValue = value
	}
	appendChild(child: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.push(child)
		child.parentNode = this
		return child
	}
	insertBefore(child: MemoryNode, before: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
		child.parentNode = this
		return child
	}
	removeChild(child: MemoryNode) {
		this.childNodes.splice(this.childNodes.indexOf(child), 1)
		child.parentNode = null
		return child
	}
	setAttribute(name: string, value: string) {
		this.attributes.set(name, value)
	}
	removeAttribute(name: string) {
		this.attributes.delete(name)
	}
	querySelector() {
		return null
	}
	querySelectorAll() {
		return []
	}
	closest() {
		return null
	}
	contains() {
		return false
	}
	addEventListener() {}
	removeEventListener() {}
}

let body: MemoryNode
const mounted: (() => void)[] = []

beforeEach(() => {
	// The running reply's clock ticks on fake time; nothing here waits for it.
	vi.useFakeTimers()
	const view = {
		HTMLIFrameElement: class {},
		setTimeout,
		clearTimeout,
		setInterval,
		clearInterval,
		addEventListener() {},
		removeEventListener() {},
		matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
		getSelection: () => null,
	}
	const document = {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		hidden: false,
		addEventListener() {},
		removeEventListener() {},
		createElement: (tag: string) => new MemoryNode(tag, document),
		createElementNS: (_namespace: string, tag: string) => new MemoryNode(tag, document),
		createTextNode: (text: string) => {
			const node = new MemoryNode('#text', document, 3)
			node.nodeValue = text
			return node
		},
	}
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('document', document)
	vi.stubGlobal('Element', MemoryNode)
	vi.stubGlobal('HTMLElement', MemoryNode)
	body = new MemoryNode('div', document)
	folds.clear()
})
afterEach(() => {
	for (const unmount of mounted.splice(0)) unmount()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

/** A conversation on screen, keeping the choices the way the window does. */
function screen(first: ThreadState, saved: WorkDisclosureChoices = {}) {
	const kept: WorkDisclosureChoices = { ...saved }
	const root = createRoot(body as unknown as HTMLElement)
	let thread = first
	let choices: WorkDisclosureChoices = { ...saved }
	const draw = () =>
		act(() =>
			flushSync(() =>
				root.render(
					createElement(Transcript, {
						thread,
						workDisclosures: choices,
						onWorkDisclosureChange: (key: string, open: boolean) => {
							kept[key] = open
							choices = { ...choices, [key]: open }
						},
					}),
				),
			),
		)
	draw()
	mounted.push(() => act(() => flushSync(() => root.unmount())))
	const fold = (name: string) => {
		const found = folds.get(name)
		if (!found) throw new Error(`no fold ${name}: ${[...folds.keys()].join(', ')}`)
		return found
	}
	return {
		kept,
		open: (name: string) => fold(name).open,
		press: (name: string, open: boolean) => {
			act(() => fold(name).press(open))
			draw()
		},
		show: (next: ThreadState) => {
			thread = next
			draw()
		},
		/** The saved record is short: what it no longer holds is gone from what the window passes. */
		forget: () => {
			choices = {}
			draw()
		},
		text: () => body.textContent,
	}
}

function begin(): ThreadState {
	return applyEvent(applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go' }), {
		kind: 'state',
		sessionId: 's',
		running: true,
		queued: [],
	})
}

function call(
	thread: ThreadState,
	id: string,
	title: string,
	status: 'pending' | 'completed' | 'failed',
	view: Record<string, unknown>,
	facts?: Record<string, unknown>,
): ThreadState {
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: {
			kind: 'tool_call',
			toolCallId: id,
			title,
			status,
			view,
			...(facts ? { facts } : {}),
		},
	} as never)
}

const command = (thread: ThreadState, id: string, status: 'pending' | 'completed' = 'completed') =>
	call(
		thread,
		id,
		'bash',
		status,
		{ kind: 'terminal', command: `echo ${id}`, output: status === 'completed' ? id : '' },
		{ kind: 'command', command: `echo ${id}`, ...(status === 'completed' ? { exitCode: 0 } : {}) },
	)

function end(thread: ThreadState): ThreadState {
	const ended = applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: { kind: 'turn_ended', stopReason: 'end_turn' },
	} as never)
	return applyEvent(ended, { kind: 'state', sessionId: 's', running: false, queued: [] })
}

describe('a step the person opened or shut', () => {
	it('stays open as more steps arrive and the reply ends', () => {
		let thread = command(begin(), 'a', 'pending')
		const page = screen(thread)
		expect(page.open('a')).toBe(false)
		page.press('a', true)
		expect(page.open('a')).toBe(true)

		thread = command(command(thread, 'a'), 'b', 'pending')
		page.show(thread)
		expect(page.open('a')).toBe(true)
		expect(page.open('b')).toBe(false)

		thread = end(command(thread, 'b'))
		page.show(thread)
		expect(page.open('a')).toBe(true)
		expect(page.open('b')).toBe(false)
	})

	it('is found as it was left when the conversation comes back', () => {
		let thread = command(command(begin(), 'a'), 'b')
		thread = end(thread)
		const first = screen(thread)
		first.press('a', true)
		for (const unmount of mounted.splice(0)) unmount()
		folds.clear()

		const again = screen(thread, first.kept)
		expect(again.open('a')).toBe(true)
		expect(again.open('b')).toBe(false)
	})

	it('is not undone when the short saved record lets go of it', () => {
		let thread = command(begin(), 'a', 'pending')
		const page = screen(thread)
		page.press('a', true)
		page.forget()

		// The row is drawn anew as it moves into a group of two.
		thread = end(command(command(thread, 'a'), 'b'))
		page.show(thread)
		expect(page.open('a')).toBe(true)
	})

	it('keeps the work block open that stood open by itself while it was opened', () => {
		let thread = command(command(begin(), 'a'), 'b', 'pending')
		// The second call waits for permission, so the block opens to show it.
		thread = applyEvent(thread, {
			kind: 'permission',
			sessionId: 's',
			projectId: 'p',
			request: { id: 'ask', calls: [{ id: 'b', name: 'bash', input: { command: 'echo b' } }] },
		} as never)
		const page = screen(thread)
		expect(page.open('work')).toBe(true)
		page.press('a', true)

		const ended = end(command(thread, 'b'))
		for (const unmount of mounted.splice(0)) unmount()
		folds.clear()
		const again = screen(ended, page.kept)
		expect(again.open('work')).toBe(true)
		expect(again.open('a')).toBe(true)
	})
})
