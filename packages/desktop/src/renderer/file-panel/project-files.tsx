import { ContextMenu } from '@base-ui/react/context-menu'
import {
	ClipboardCopy,
	Copy,
	ExternalLink,
	FolderOpen,
	Globe,
	SquareCode,
	SquareTerminal,
} from 'lucide-react'
import { type ReactNode, createContext, useContext, useEffect, useMemo, useState } from 'react'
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
	if (!inBrowser && !files?.actions) return link
	return (
		<ContextMenu.Root>
			<ContextMenu.Trigger render={link} />
			<ContextMenu.Portal>
				<ContextMenu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="conversation-actions-positioner"
				>
					<ContextMenu.Popup className="conversation-actions-popup" aria-label="File actions">
						{inBrowser && (
							<ContextMenu.Item
								className="conversation-actions-item"
								onClick={() => inBrowser(hit.path)}
							>
								<Globe className="size-4" aria-hidden="true" />
								<span className="conversation-actions-label">Open in Browser</span>
							</ContextMenu.Item>
						)}
						<FileActionItems hit={hit} />
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	)
}

const ACTION_ICON = {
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
function FileActionItems({ hit }: { hit: { path: string; line?: number; root?: string } }) {
	const files = useContext(ProjectFilesContext)
	return files?.actions?.(hit.path, hit.line, hit.root).map((action) => {
		const Icon = ACTION_ICON[action.id]
		return (
			<ContextMenu.Item key={action.id} className="conversation-actions-item" onClick={action.run}>
				<Icon className="size-4" aria-hidden="true" />
				<span className="conversation-actions-label">{action.label}</span>
			</ContextMenu.Item>
		)
	})
}
