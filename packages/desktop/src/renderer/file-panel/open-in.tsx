import { Menu } from '@base-ui/react/menu'
import { ExternalLink, Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isTextOutput, mayOpenWithSystem } from '../../shared/output-files.js'
import type { DesktopApi } from '../../shared/protocol.js'
import '../conversation-actions-menu.css'
import { ChevronDownIcon, FolderIcon, TerminalIcon } from '../icons.js'
import { Button } from '../ui/button.js'
import { FLOATING_PADDING } from '../ui/floating.js'
import { CodeIcon, VsCodeIcon } from './file-icons.js'

export type Editor = { id: 'vscode' | 'cursor'; label: string }
export type OpenTarget = 'editor' | 'file-manager' | 'terminal' | 'system'

/** An outside terminal opens only on Windows; anywhere else the entry could only refuse. */
export const terminalOpensHere = (): boolean => /Win/.test(navigator.platform)

/**
 * Where "Open" takes a file: an editor for text, and the computer's own program for a document,
 * sheet, slides or picture, or when no editor was found. Only result kinds go to that program.
 */
export function preferredTarget(path: string, editors: readonly Editor[]): 'editor' | 'system' {
	return mayOpenWithSystem(path) && (!editors[0] || !isTextOutput(path)) ? 'system' : 'editor'
}

const found = new WeakMap<object, Promise<Editor[]>>()
/** The choice each window's list was asked under. */
const askedUnder = new WeakMap<object, string>()
const MAX_ATTEMPTS = 3
const RETRY_MS = 1000

/**
 * Editors on this machine, asked once per window and remembered; empty while unknown or when
 * there are none. A failed ask is not remembered, and is repeated a few times, because a pane's
 * bridge can refuse a call made in its very first moments.
 */
export function useEditors(api: DesktopApi | undefined, wanted = true): Editor[] {
	const [editors, setEditors] = useState<Editor[]>([])
	const [attempt, setAttempt] = useState(0)
	const [choice, setChoice] = useState(() => (api ? (askedUnder.get(api) ?? '') : ''))
	// Another editor chosen in Settings changes which one comes first, and so what the menus name.
	useEffect(
		() =>
			api?.onEvent?.((event) => {
				if (event.kind === 'settings') setChoice(event.settings.openFilesIn)
			}),
		[api],
	)
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt asks again.
	useEffect(() => {
		if (!wanted || !api?.projectEditors) return
		let current = true
		let timer: ReturnType<typeof setTimeout> | undefined
		if ((askedUnder.get(api) ?? '') !== choice) {
			askedUnder.set(api, choice)
			found.delete(api)
		}
		let pending = found.get(api)
		if (!pending) {
			pending = api.projectEditors()
			found.set(api, pending)
		}
		pending.then(
			(value) => current && setEditors(value),
			() => {
				found.delete(api)
				if (current && attempt + 1 < MAX_ATTEMPTS)
					timer = setTimeout(() => setAttempt(attempt + 1), RETRY_MS)
			},
		)
		return () => {
			current = false
			clearTimeout(timer)
		}
	}, [api, wanted, attempt, choice])
	return editors
}

/** What the menus offer. The host opens the first editor it found, so only that one is named. */
export function openInEntries(
	path: string,
	editors: readonly Editor[],
): { target: OpenTarget; label: string }[] {
	const [editor] = editors
	return [
		...(mayOpenWithSystem(path)
			? [{ target: 'system' as const, label: 'Open in default app' }]
			: []),
		...(editor ? [{ target: 'editor' as const, label: `Open in ${editor.label}` }] : []),
		{ target: 'file-manager', label: 'Show in folder' },
		...(terminalOpensHere() ? [{ target: 'terminal' as const, label: 'Open terminal here' }] : []),
	]
}

export function EditorIcon({ editor }: { editor?: Editor }) {
	return editor?.id === 'vscode' ? (
		<VsCodeIcon className="size-4" />
	) : (
		<CodeIcon className="size-4" />
	)
}

const TARGET_ICON = {
	editor: CodeIcon,
	'file-manager': FolderIcon,
	terminal: TerminalIcon,
	system: ExternalLink,
} as const

/** "Open" takes the file to its preferred place; the arrow lists the other places. */
export function OpenInButton({
	path,
	editors,
	onOpen,
	onOpenInBrowser,
}: {
	path: string
	editors: readonly Editor[]
	onOpen: (target: OpenTarget) => void
	onOpenInBrowser?: () => void
}) {
	const [editor] = editors
	const entries = openInEntries(path, editors)
	const main = preferredTarget(path, editors)
	return (
		<div className="open-in" title="Open file">
			<Button
				type="button"
				variant="ghost"
				size="xs"
				className="open-in-main"
				disabled={main === 'editor' && !editor}
				title={
					main === 'system'
						? 'Open in default app'
						: editor
							? `Open in ${editor.label}`
							: 'No editor was found on this computer.'
				}
				onClick={() => onOpen(main)}
			>
				{main === 'system' ? <ExternalLink aria-hidden="true" /> : <EditorIcon editor={editor} />}
				Open
			</Button>
			<Menu.Root>
				<Menu.Trigger
					render={<Button variant="ghost" size="icon-xs" className="open-in-more" />}
					aria-label="More ways to open"
				>
					<ChevronDownIcon className="size-3.5" aria-hidden="true" />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner
						collisionPadding={FLOATING_PADDING}
						className="conversation-actions-positioner"
						align="end"
						sideOffset={6}
					>
						<Menu.Popup className="conversation-actions-popup" aria-label="Open file">
							{onOpenInBrowser && (
								<Menu.Item className="conversation-actions-item" onClick={onOpenInBrowser}>
									<Globe className="size-4" aria-hidden="true" />
									<span className="conversation-actions-label">Open in Browser</span>
								</Menu.Item>
							)}
							{entries.map((entry) => {
								const Icon = TARGET_ICON[entry.target]
								return (
									<Menu.Item
										key={entry.target}
										className="conversation-actions-item"
										onClick={() => onOpen(entry.target)}
									>
										{entry.target === 'editor' ? (
											<EditorIcon editor={editor} />
										) : (
											<Icon aria-hidden="true" />
										)}
										<span className="conversation-actions-label">{entry.label}</span>
									</Menu.Item>
								)
							})}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
		</div>
	)
}
