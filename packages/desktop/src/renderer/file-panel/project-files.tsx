import { ContextMenu } from '@base-ui/react/context-menu'
import {
	ClipboardCopy,
	Copy,
	ExternalLink,
	FolderOpen,
	Globe,
	MessageSquarePlus,
	SquareCode,
	SquareTerminal,
} from 'lucide-react'
import {
	type ReactElement,
	type ReactNode,
	createContext,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import { isHtmlPage } from '../outputs-model.js'
import '../conversation-actions-menu.css'
import { FLOATING_PADDING } from '../ui/floating.js'
import { FileTypeIcon } from './file-icons.js'
import type { FileLinkAction } from './file-link-actions.js'
import { type ResolvedRefs, pathCandidates } from './project-refs.js'

/** What a reply's file links need: one batched lookup, and a way to show a file in the panel. */
export interface ProjectFiles {
	resolve(refs: readonly string[]): Promise<ResolvedRefs>
	/**
	 * `system` is set by Ctrl or Cmd with the press: open the file in its default app. `root` is
	 * the folder the host found it in.
	 */
	open(path: string, line?: number, system?: boolean, root?: string): void
	openInBrowser?: (path: string) => void
	/** What a right-click on a file link offers, asked when the menu opens. */
	actions?: (path: string, line?: number, root?: string) => FileLinkAction[]
}

/** Absent in a chat without a project and in a Pal conversation, so nothing there becomes a link. */
export const ProjectFilesContext = createContext<ProjectFiles | null>(null)

/** For the reply to a message that asked for a review: how its file links resolve and open. */
export const ReviewLinksContext = createContext<
	((asked: string, files: ProjectFiles) => ProjectFiles | undefined) | null
>(null)

/** The file links of the turn that answers `asked`. */
export function useTurnFiles(asked: string | undefined): ProjectFiles | null {
	const files = useContext(ProjectFilesContext)
	const review = useContext(ReviewLinksContext)
	return useMemo(
		() => (files && asked !== undefined ? (review?.(asked, files) ?? files) : files),
		[files, review, asked],
	)
}

const none: ResolvedRefs = new Map()
export const ResolvedRefsContext = createContext<ResolvedRefs>(none)

/**
 * The file references of one reply, looked up once it has settled. Streaming text never
 * triggers a lookup, and an unchanged reply reuses the host's earlier answer.
 */
export function useResolvedRefs(text: string, settled: boolean): ResolvedRefs {
	const files = useContext(ProjectFilesContext)
	const candidates = useMemo(
		() => (files && settled ? pathCandidates(text) : []),
		[files, settled, text],
	)
	const [found, setFound] = useState<{ refs: readonly string[]; value: ResolvedRefs }>({
		refs: [],
		value: none,
	})
	useEffect(() => {
		if (!files || candidates.length === 0) return
		let current = true
		void files.resolve(candidates).then((value) => {
			if (current) setFound({ refs: candidates, value })
		})
		return () => {
			current = false
		}
	}, [files, candidates])
	return found.refs === candidates ? found.value : none
}

/** True below a resolved file link, so a nested one stays text instead of nesting buttons. */
const InsideFileLinkContext = createContext(false)

export function ProjectFileLink({
	hit,
	children,
}: { hit: { path: string; line?: number; root?: string }; children?: ReactNode }) {
	const files = useContext(ProjectFilesContext)
	const inside = useContext(InsideFileLinkContext)
	if (inside) return <>{children}</>
	const open = (event: { ctrlKey: boolean; metaKey: boolean }) =>
		files?.open(hit.path, hit.line, event.ctrlKey || event.metaKey, hit.root)
	const [first = ''] = typeof children === 'string' ? children : ''
	const rest = typeof children === 'string' ? children.slice(first.length) : children
	// Not a <button>: a button is one box, so a long path would drop to its own line and take the
	// whole width with it. This breaks across lines with the words around it.
	const link = (
		// biome-ignore lint/a11y/useSemanticElements: a button element cannot wrap across lines.
		<span
			role="button"
			tabIndex={0}
			className="message-file-link"
			title={hit.line ? `${hit.path}:${hit.line}` : hit.path}
			onClick={open}
			onKeyDown={(event) => {
				if (event.key !== 'Enter' && event.key !== ' ') return
				event.preventDefault()
				open(event)
			}}
		>
			{/* The mark never stands alone at the end of a line: it keeps the first letter with it. */}
			<span className="message-file-link-head">
				<FileTypeIcon path={hit.path} />
				{first && <span>{first}</span>}
			</span>
			<span>
				<InsideFileLinkContext.Provider value={true}>{rest}</InsideFileLinkContext.Provider>
			</span>
		</span>
	)
	const openInBrowser = files?.openInBrowser
	const inBrowser = openInBrowser && isHtmlPage(hit.path) ? openInBrowser : undefined
	const actions = files?.actions
	if (!inBrowser && !actions) return link
	return (
		<FileContextMenu
			render={link}
			actions={actions ? () => actions(hit.path, hit.line, hit.root) : undefined}
			inBrowser={inBrowser ? () => inBrowser(hit.path) : undefined}
		/>
	)
}

/** The key that opens a row's menu from the keyboard; a Mac has no key of its own for it. */
const opensFileMenu = (event: { key: string; shiftKey: boolean }) =>
	event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')

/**
 * The right-click menu of a file, on a link in a reply and on a row of the Files tree; Shift+F10
 * and the context-menu key open it too. `render` is the element it belongs to.
 */
export function FileContextMenu({
	render,
	actions,
	inBrowser,
}: {
	render: ReactElement
	/** Asked only when the menu is open. */
	actions?: (() => FileLinkAction[]) | undefined
	inBrowser?: (() => void) | undefined
}) {
	// "Add to message" moves focus to the message box, so it runs once the menu has let go of it.
	const later = useRef<(() => void) | undefined>(undefined)
	const added = useRef(false)
	return (
		<ContextMenu.Root
			onOpenChange={(open) => {
				if (open) added.current = false
			}}
			onOpenChangeComplete={(open) => {
				if (open) return
				const run = later.current
				later.current = undefined
				run?.()
			}}
		>
			<ContextMenu.Trigger
				render={render}
				onKeyDown={(event) => {
					if (!opensFileMenu(event)) return
					event.preventDefault()
					const box = event.currentTarget.getBoundingClientRect()
					event.currentTarget.dispatchEvent(
						new MouseEvent('contextmenu', {
							bubbles: true,
							cancelable: true,
							clientX: box.left + 8,
							clientY: box.bottom,
						}),
					)
				}}
			/>
			<ContextMenu.Portal>
				<ContextMenu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="conversation-actions-positioner"
				>
					<ContextMenu.Popup
						className="conversation-actions-popup"
						aria-label="File actions"
						finalFocus={() => !added.current}
					>
						<FileMenuItems
							actions={actions}
							inBrowser={inBrowser}
							onAdd={(run) => {
								added.current = true
								later.current = run
							}}
						/>
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	)
}

const ACTION_ICON = {
	'add-to-message': MessageSquarePlus,
	editor: SquareCode,
	'file-manager': FolderOpen,
	terminal: SquareTerminal,
	system: ExternalLink,
	browser: Globe,
	'copy-path': Copy,
	'copy-relative-path': Copy,
	'copy-contents': ClipboardCopy,
} as const

/** Rendered inside the open menu only, so a reply's links cost nothing until one is asked. */
function FileMenuItems({
	actions,
	inBrowser,
	onAdd,
}: {
	actions: (() => FileLinkAction[]) | undefined
	inBrowser: (() => void) | undefined
	onAdd: (run: () => void) => void
}) {
	const items = actions?.() ?? []
	const add = items.find((action) => action.id === 'add-to-message')
	const item = (action: FileLinkAction) => {
		const Icon = ACTION_ICON[action.id]
		return (
			<ContextMenu.Item
				key={action.id}
				className="conversation-actions-item"
				onClick={action.id === 'add-to-message' ? () => onAdd(action.run) : action.run}
			>
				<Icon className="size-4" aria-hidden="true" />
				<span className="conversation-actions-label">{action.label}</span>
			</ContextMenu.Item>
		)
	}
	return (
		<>
			{add && item(add)}
			{inBrowser && (
				<ContextMenu.Item className="conversation-actions-item" onClick={inBrowser}>
					<Globe className="size-4" aria-hidden="true" />
					<span className="conversation-actions-label">Open in Browser</span>
				</ContextMenu.Item>
			)}
			{items.filter((action) => action !== add).map(item)}
		</>
	)
}
