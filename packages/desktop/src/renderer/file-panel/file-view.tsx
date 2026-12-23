import {
	type LineAnnotation,
	type SelectedLineRange,
	getFiletypeFromFileName,
	getSharedHighlighter,
} from '@pierre/diffs'
import { CodeView, type CodeViewHandle, File } from '@pierre/diffs/react'
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopApi, ProjectFileContent } from '../../shared/protocol.js'
import { type CodePrefs, useCodePrefs } from '../code-prefs.js'
import { CopyButton } from '../copy-button.js'
import { DIFF_VIEW_UNSAFE_CSS } from '../diff-theme.js'
import { DocumentPage } from '../document-page.js'
import { DocumentPreview } from '../document-preview/document-preview.js'
import { previewKindOf } from '../document-preview/preview-kind.js'
import { ChevronRightIcon } from '../icons.js'
import { LineComment, shownComments } from '../line-comments.js'
import { LineFeedback, revealLine, useLineFeedback } from '../line-feedback.js'
import { lineReference, referenceKey, referenceRange } from '../line-reference.js'
import type { DocumentOptions } from '../message.js'
import { plainErrorText } from '../plain-error.js'
import { Button } from '../ui/button.js'
import { FileEditor, type FileEdits } from './file-editor.js'
import { fileDraftKey } from './file-tabs.js'
import { baseNameOf, isMarkdownPath, relativeProjectPath } from './project-refs.js'

/** Past this many lines the source is virtualised. */
export const CODE_VIEW_LINES = 5000

export type FileLoad =
	| { path: string; status: 'loading' }
	| { path: string; status: 'error'; message: string }
	| { path: string; status: 'ready'; content: ProjectFileContent }

/** Reads one file; a slower answer for a file the person already left never replaces the current one. */
export function useProjectFile(
	api: DesktopApi,
	projectId: string,
	path: string,
	refreshToken = 0,
): FileLoad {
	const [state, setState] = useState<{ projectId: string; load: FileLoad }>()

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new token reads the file again.
	useEffect(() => {
		let current = true
		// A refresh of the file already on screen keeps it there until the new text arrives.
		const show = (load: FileLoad) => {
			if (current) setState({ projectId, load })
		}
		const read = api.readProjectFile
		if (!read) {
			show({ path, status: 'error', message: 'Files cannot be read in this version of Namzu.' })
			return
		}
		read(projectId, path).then(
			(content) => show({ path, status: 'ready', content }),
			(failure) =>
				show({
					path,
					status: 'error',
					message: plainErrorText(failure, 'read the file'),
				}),
		)
		return () => {
			current = false
		}
	}, [api, projectId, path, refreshToken])
	return state?.projectId === projectId && state.load.path === path
		? state.load
		: { path, status: 'loading' }
}

function Metadata({ rows }: { rows: { key: string; value: string }[] }) {
	return (
		<section className="file-metadata" aria-label="Metadata">
			<h3>Metadata</h3>
			<dl>
				{rows.map((row, index) => (
					// Keys can repeat in hand-written YAML, so the position keeps rows apart.
					<div key={`${index}:${row.key}`}>
						<dt>{row.key}</dt>
						<dd>{row.value}</dd>
					</div>
				))}
			</dl>
		</section>
	)
}

function ProjectImage({
	api,
	projectId,
	path,
	alt,
}: { api: DesktopApi; projectId: string; path: string; alt?: string }) {
	const load = useProjectFile(api, projectId, path)
	if (load.status === 'ready' && load.content.kind === 'image' && load.content.image)
		return <img src={load.content.image} alt={alt ?? ''} className="document-image" />
	return (
		<span className="notice">
			{alt || baseNameOf(path)}
			{load.status === 'loading' ? '…' : ' (not available)'}
		</span>
	)
}

function DocumentView({
	api,
	projectId,
	path,
	content,
	onOpenPath,
}: {
	api: DesktopApi
	projectId: string
	path: string
	content: ProjectFileContent
	onOpenPath: (path: string) => void
}) {
	const options = useMemo<DocumentOptions>(
		() => ({
			link: (href, children): ReactNode => {
				// Web links keep the message behaviour: system browser behind a link card.
				if (!href || /^https?:/i.test(href)) return undefined
				const target = relativeProjectPath(path, href)
				if (!target) return <span className="document-inert-link">{children}</span>
				return (
					<button
						type="button"
						className="document-file-link"
						title={target}
						onClick={() => onOpenPath(target)}
					>
						{children}
					</button>
				)
			},
			image: (src, alt) => {
				const target = src ? relativeProjectPath(path, src) : undefined
				return target ? (
					<ProjectImage api={api} projectId={projectId} path={target} alt={alt} />
				) : (
					<span className="notice">{alt || 'Image'}</span>
				)
			},
		}),
		[api, projectId, path, onOpenPath],
	)
	const copyText = content.text ?? content.markdown ?? ''
	return (
		<DocumentPage
			text={content.markdown ?? content.text ?? ''}
			options={options}
			lead={
				<>
					<CopyButton text={copyText} label="Copy file contents" className="file-document-copy" />
					{content.frontmatter && content.frontmatter.length > 0 && (
						<Metadata rows={content.frontmatter} />
					)}
				</>
			}
		/>
	)
}

/**
 * The File component starts its own highlighter lazily and, on a page that has not drawn a diff
 * yet, never paints; loading the shared one first (with the file's language) avoids that.
 */
function useHighlighterReady(path: string, themes: CodePrefs): boolean {
	const [ready, setReady] = useState(false)
	useEffect(() => {
		let current = true
		setReady(false)
		getSharedHighlighter({
			themes: [themes.light, themes.dark],
			langs: [getFiletypeFromFileName(path) ?? 'text'],
			preferredHighlighter: 'shiki-wasm',
		}).then(
			() => current && setReady(true),
			// A highlighter that cannot load still leaves the plain text readable.
			() => current && setReady(true),
		)
		return () => {
			current = false
		}
	}, [path, themes])
	return ready
}

export function SourceView({
	path,
	text,
	dark,
	line,
}: { path: string; text: string; dark: boolean; line?: number }) {
	const themes = useCodePrefs()
	const ready = useHighlighterReady(path, themes)
	const lineFeedback = useContext(LineFeedback)
	const jump = lineFeedback?.jump
	const target = jump && !jump.reference.side && jump.reference.path === path ? jump : undefined
	const feedback = useLineFeedback(text, target)
	const view = useRef<CodeViewHandle<unknown, undefined>>(null)
	const revealed = useRef<SelectedLineRange | null>(null)
	const requested = useMemo(
		() => (target ? referenceRange(target.reference) : line ? { start: line, end: line } : null),
		[target, line],
	)
	const lines = useMemo(() => text.split('\n').length, [text])
	const file = useMemo(() => ({ name: path, contents: text }), [path, text])
	// Stable objects: the highlighter restarts its work when its options change identity.
	const options = useMemo(
		() => ({
			theme: { light: themes.light, dark: themes.dark },
			themeType: dark ? ('dark' as const) : ('light' as const),
			preferredHighlighter: 'shiki-wasm' as const,
			// Long lines wrap in a narrow pane, their line numbers kept beside the first row of each. A file
			// long enough to be drawn in a virtual list keeps its lines on one row each, as it measures them so.
			overflow: lines > CODE_VIEW_LINES ? ('scroll' as const) : ('wrap' as const),
			unsafeCSS: DIFF_VIEW_UNSAFE_CSS,
		}),
		[dark, lines, themes],
	)
	const select = (range: SelectedLineRange | null) =>
		feedback.onSelect(range, range ? lineReference(path, text, range) : undefined)
	const comments = shownComments(
		lineFeedback?.comments,
		(item) => item.side === undefined && item.path === path,
	)
	// Every comment waiting on this file, those made in Changes too.
	const waiting = lineFeedback?.comments?.list.filter((item) => item.path === path).length ?? 0
	const commentLines = comments.map((item) => item.end).join()
	// biome-ignore lint/correctness/useExhaustiveDependencies: the comments matter by their lines alone.
	const annotations = useMemo<LineAnnotation<unknown>[]>(
		() => comments.map((item, index) => ({ lineNumber: item.end, metadata: index })),
		[commentLines],
	)
	const renderAnnotation = (annotation: { metadata?: unknown }) => {
		const comment = comments[annotation.metadata as number]
		if (!comment) return null
		return (
			<LineComment
				key={referenceKey(comment)}
				reference={comment}
				stale={lineReference(path, text, referenceRange(comment))?.excerpt !== comment.excerpt}
			/>
		)
	}
	const fileOptions = {
		...options,
		disableFileHeader: true,
		enableLineSelection: feedback.enabled,
		onLineSelected: select,
		onPostRender: (node: HTMLElement) => {
			if (requested && revealed.current !== requested && revealLine(node, requested))
				revealed.current = requested
		},
	}
	const viewOptions = useMemo(
		() => ({ ...options, stickyHeaders: false, enableLineSelection: feedback.enabled }),
		[options, feedback.enabled],
	)
	// A virtualised item is redrawn only under a new version.
	const version = useRef(0)
	const items = useMemo(() => {
		version.current += 1
		return [{ id: path, type: 'file' as const, file, annotations, version: version.current }]
	}, [path, file, annotations])
	// A chip click takes precedence over the previous interactive selection.
	const selected = feedback.range === undefined ? requested : feedback.range
	useEffect(() => {
		if (ready && requested && lines > CODE_VIEW_LINES)
			view.current?.scrollTo({ type: 'range', id: path, range: requested, align: 'center' })
	}, [ready, requested, lines, path])
	return (
		<div className="file-source" data-virtual={lines > CODE_VIEW_LINES || undefined}>
			<div className="file-document-copy-row sticky top-0 z-10 gap-1">
				{waiting > 0 && (
					<span className="line-comment-count">
						{waiting === 1 ? '1 comment' : `${waiting} comments`} on this file, not sent yet
					</span>
				)}
				<CopyButton text={text} label="Copy file contents" />
				{feedback.action}
			</div>
			{!ready ? null : lines > CODE_VIEW_LINES ? (
				<CodeView
					ref={view}
					className="file-code-view"
					items={items}
					options={viewOptions}
					selectedLines={selected ? { id: path, range: selected } : null}
					onSelectedLinesChange={(selection) => select(selection?.range ?? null)}
					renderAnnotation={renderAnnotation}
				/>
			) : (
				<File
					className="diff-code-view"
					file={file}
					selectedLines={selected}
					options={fileOptions}
					lineAnnotations={annotations}
					renderAnnotation={renderAnnotation}
				/>
			)}
		</div>
	)
}

/** One open file: Markdown as a document, text as source, an image, or a plain reason. */
export function FileView({
	api,
	projectId,
	path,
	line,
	showSource,
	dark,
	editorLabel,
	onOpenPath,
	onOpenInEditor,
	onOpenInDefaultApp,
	onShowInFolder,
	refreshToken,
	edits,
}: {
	edits: FileEdits
	/** Changes when this preview should read the file again. */
	refreshToken?: number
	api: DesktopApi
	projectId: string
	path: string
	line?: number
	showSource: boolean
	dark: boolean
	editorLabel?: string
	onOpenPath: (path: string) => void
	onOpenInEditor: () => void
	/** Present when this file is better opened by the computer's own program than by an editor. */
	onOpenInDefaultApp?: () => void
	onShowInFolder?: () => void
}) {
	const load = useProjectFile(api, projectId, path, (refreshToken ?? 0) + edits.refresh)
	const draft = edits.drafts.get(fileDraftKey(projectId, path))
	const [editing, setEditing] = useState(Boolean(draft))
	if (draft || (editing && load.status === 'ready' && load.content.revision)) {
		return (
			<FileEditor
				edits={edits}
				projectId={projectId}
				path={path}
				content={load.status === 'ready' ? load.content : undefined}
				loading={load.status === 'loading'}
				onExit={() => setEditing(false)}
			/>
		)
	}
	if (load.status === 'loading')
		return <p className="file-view-note">Opening {baseNameOf(path)}…</p>
	if (load.status === 'error')
		return (
			<p className="file-view-note" role="alert">
				{load.message}
			</p>
		)
	const { content } = load
	if (content.kind === 'image' && content.image)
		return (
			<div className="file-image">
				<img src={content.image} alt={baseNameOf(path)} />
			</div>
		)
	// A document or a table is drawn by the viewer page, from the file's bytes read again by the host.
	const preview = previewKindOf(path)
	// A PDF that holds only plain characters reads as text, so the name decides, not the kind.
	const drawn = preview?.kind === 'document' || (preview?.kind === 'table' && !showSource)
	if (drawn && api.readProjectDocument) {
		return (
			<DocumentPreview
				key={path}
				api={api}
				projectId={projectId}
				path={path}
				dark={dark}
				onFolder={onShowInFolder}
			/>
		)
	}
	if (content.kind === 'text' && content.text !== undefined) {
		return (
			<div className="file-text-preview">
				{api.writeProjectFile && content.revision && (
					<div className="file-editor-actions">
						<Button type="button" size="xs" variant="outline" onClick={() => setEditing(true)}>
							Edit
						</Button>
					</div>
				)}
				{isMarkdownPath(path) && !showSource ? (
					<DocumentView
						api={api}
						projectId={projectId}
						path={path}
						content={content}
						onOpenPath={onOpenPath}
					/>
				) : (
					<SourceView path={path} text={content.text} dark={dark} line={line} />
				)}
			</div>
		)
	}
	return (
		<div className="file-view-note">
			<p>
				{content.kind === 'too-large'
					? 'This file is too large to show here.'
					: 'This file is not text, so it cannot be shown here.'}
			</p>
			{onOpenInDefaultApp ? (
				<Button type="button" size="xs" variant="outline" onClick={onOpenInDefaultApp}>
					Open in default app
				</Button>
			) : (
				editorLabel && (
					<Button type="button" size="xs" variant="outline" onClick={onOpenInEditor}>
						Open in {editorLabel}
					</Button>
				)
			)}
		</div>
	)
}

/** The last segment of a folder path, either separator; empty when the path names nothing. */
export function folderBasename(folder: string | undefined): string {
	return (
		(folder ?? '')
			.replace(/[\\/]+$/, '')
			.split(/[\\/]/)
			.pop() ?? ''
	)
}

/**
 * folder › folder › file: each folder shows itself in the tree. The root segment is the folder's
 * own name, as the disk has it; a project renamed in Namzu keeps its display name as the title.
 */
export function FileBreadcrumb({
	projectName,
	projectFolder,
	path,
	onReveal,
}: {
	projectName: string
	/** The project's folder on disk; absent, the display name stands in. */
	projectFolder?: string
	path: string
	onReveal: (folder: string) => void
}) {
	const parts = path.split('/')
	const rootName = folderBasename(projectFolder) || projectName
	return (
		<nav className="file-breadcrumb" aria-label="File location">
			<button
				type="button"
				className="file-crumb"
				title={rootName !== projectName ? projectName : undefined}
				onClick={() => onReveal('')}
			>
				{rootName}
			</button>
			{parts.length > 1 && (
				<span className="file-crumb-gap" aria-hidden="true">
					›…
				</span>
			)}
			{parts.map((part, index) => {
				const last = index === parts.length - 1
				const folder = parts.slice(0, index + 1).join('/')
				return (
					<span key={folder} className="file-crumb-item" data-middle={!last || undefined}>
						<ChevronRightIcon aria-hidden="true" />
						{last ? (
							<strong className="file-crumb-current" title={path}>
								{part}
							</strong>
						) : (
							<button type="button" className="file-crumb" onClick={() => onReveal(folder)}>
								{part}
							</button>
						)}
					</span>
				)
			})}
		</nav>
	)
}
