import type { DiffLineAnnotation, SelectedLineRange } from '@pierre/diffs'
import { MultiFileDiff } from '@pierre/diffs/react'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeHunkView } from '../../shared/change-protocol.js'
import { type PictureDiffView, isPicturePath } from '../../shared/picture.js'
import { CUT_NOTE, formatLineCount } from '../changes-totals.js'
import { useCodePrefs } from '../code-prefs.js'
import { useFileNotes } from '../diff-notes.js'
import { DIFF_VIEW_UNSAFE_CSS } from '../diff-theme.js'
import { LineComment, shownComments } from '../line-comments.js'
import { LineFeedback, revealLine, useLineFeedback } from '../line-feedback.js'
import {
	type LineReference,
	lineReference,
	referenceKey,
	referenceRange,
} from '../line-reference.js'
import { gateNotice, richDiffVerdict } from './diff-gate.js'
import { type ReviewFile, unifiedDiff } from './model.js'
import { PictureSides } from './picture-sides.js'

export type DiffBody =
	| { state: 'loading' }
	| { state: 'error'; message: string }
	| {
			state: 'ready'
			before: string | null
			after: string | null
			binary: boolean
			truncated: boolean
			/** A changed picture, drawn in place of the text. */
			picture?: PictureDiffView
			/** Stands for a picture's content in the "viewed" mark. */
			stamp?: string
			/** A staged or unstaged read: what a write sends back, and git's blocks. */
			fingerprint?: string
			hunks?: readonly ChangeHunkView[]
	  }

/** The writes offered under each block of a staged or unstaged diff. */
export interface BlockActions {
	scope: 'staged' | 'unstaged'
	busy: boolean
	onBlock: (action: 'stage' | 'unstage' | 'revert', index: number) => void
}

function BlockButtons({
	index,
	count,
	blocks,
}: { index: number; count: number; blocks: BlockActions }) {
	const which = `block ${index + 1} of ${count}`
	const button = (action: 'stage' | 'unstage' | 'revert', label: string) => (
		<button
			type="button"
			className="changes-gate-button"
			aria-label={`${label} ${which}`}
			disabled={blocks.busy}
			onClick={() => blocks.onBlock(action, index)}
		>
			{label}
		</button>
	)
	return (
		<div className="changes-block-actions">
			{blocks.scope === 'staged' ? (
				button('unstage', 'Unstage')
			) : (
				<>
					{button('revert', 'Revert')}
					{button('stage', 'Stage')}
				</>
			)}
		</div>
	)
}

/** The patch text of a file: one block per edit when it was edited more than once. */
export function patchOf(file: ReviewFile, before: string, after: string): string {
	if (file.edits && file.edits.length > 1)
		return file.edits.map((edit) => unifiedDiff(file.path, edit.before, edit.after)).join('')
	return unifiedDiff(file.path, before, after, file.oldPath)
}

function PaneMessage({ children }: { children: string }) {
	return <p className="changes-message">{children}</p>
}

function SelectableDiff({
	path,
	oldPath,
	before,
	after,
	options,
	comparison,
	edit,
	hunks,
	blocks,
}: {
	path: string
	oldPath?: string
	before: string
	after: string
	options: NonNullable<Parameters<typeof MultiFileDiff>[0]['options']>
	comparison: string
	edit?: number
	hunks?: readonly ChangeHunkView[]
	blocks?: BlockActions
}) {
	const lineFeedback = useContext(LineFeedback)
	const jump = lineFeedback?.jump
	const target =
		jump?.reference.path === path &&
		jump.reference.comparison === comparison &&
		jump.reference.edit === edit
			? jump
			: undefined
	const contents = useMemo(() => ({ comparison, before, after }), [comparison, before, after])
	const feedback = useLineFeedback(contents, target, true)
	const requested = useMemo(() => (target ? referenceRange(target.reference) : null), [target])
	const revealed = useRef<SelectedLineRange | null>(null)
	const comments = shownComments(
		lineFeedback?.comments,
		(item) =>
			item.path === path &&
			item.side !== undefined &&
			item.comparison === comparison &&
			item.edit === edit,
	)
	const commentLines = comments.map((item) => `${item.side}:${item.end}`).join()
	const notes = useFileNotes(path, comparison, edit)
	// Each annotation says what it is; the viewer types it as unknown.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the comments matter by their lines alone.
	const annotations: DiffLineAnnotation<unknown>[] = useMemo(
		() => [
			...(blocks && hunks?.length
				? hunks.map((hunk, index) => ({
						side: hunk.side === 'old' ? ('deletions' as const) : ('additions' as const),
						lineNumber: hunk.line,
						metadata: index,
					}))
				: []),
			...comments.map((item, index) => ({
				side: item.side === 'old' ? ('deletions' as const) : ('additions' as const),
				lineNumber: item.end,
				metadata: { comment: index },
			})),
			...notes.notes.map((note) => ({
				side: note.side === 'old' ? ('deletions' as const) : ('additions' as const),
				lineNumber: note.line,
				metadata: { note: note.key },
			})),
		],
		[blocks, hunks, commentLines, notes.lines],
	)
	const annotation = (metadata: unknown) => {
		if (typeof metadata === 'number')
			return blocks ? (
				<BlockButtons index={metadata} count={hunks?.length ?? 0} blocks={blocks} />
			) : null
		if ('note' in (metadata as object)) return notes.render((metadata as { note: string }).note)
		const comment: LineReference | undefined = comments[(metadata as { comment: number }).comment]
		if (!comment) return null
		const text = comment.side === 'old' ? before : after
		const now = lineReference(path, text, referenceRange(comment), { comparison, edit })
		return (
			<LineComment
				key={referenceKey(comment)}
				reference={comment}
				stale={now?.excerpt !== comment.excerpt}
			/>
		)
	}
	return (
		<>
			{feedback.action}
			<MultiFileDiff
				className="diff-code-view"
				oldFile={{ name: oldPath ?? path, contents: before }}
				newFile={{ name: path, contents: after }}
				selectedLines={feedback.range === undefined ? requested : feedback.range}
				lineAnnotations={annotations}
				renderAnnotation={(item) => annotation(item.metadata)}
				options={{
					...options,
					enableLineSelection: feedback.enabled,
					expandUnchanged: options.expandUnchanged || Boolean(target),
					onLineSelected: (range) =>
						feedback.onSelect(
							range,
							range
								? lineReference(path, range.side === 'deletions' ? before : after, range, {
										comparison,
										edit,
									})
								: undefined,
						),
					onPostRender: (node) => {
						if (requested && revealed.current !== requested && revealLine(node, requested))
							revealed.current = requested
					},
				}}
			/>
		</>
	)
}

/** One file's diff body: the pierre view, or the note that says why there is none. */
/** Told which large files are shown in full, against the gate. */
export const ShownInFull = createContext<((path: string, full: boolean) => void) | undefined>(
	undefined,
)

export function FileBody({
	file,
	body,
	split,
	wrap,
	highlight,
	dark,
	fullContext,
	comparison,
	blocks,
}: {
	file: ReviewFile
	body: DiffBody
	blocks?: BlockActions
	split: boolean
	wrap: boolean
	/** Changed words inside a changed line are marked. */
	highlight: boolean
	dark: boolean
	/** A working-tree file shows every line; a receipt shows its hunks. */
	fullContext: boolean
	comparison: string
}) {
	const themes = useCodePrefs()
	const options = useMemo(
		() => ({
			theme: { light: themes.light, dark: themes.dark },
			themeType: dark ? ('dark' as const) : ('light' as const),
			preferredHighlighter: 'shiki-wasm' as const,
			diffStyle: split ? ('split' as const) : ('unified' as const),
			diffIndicators: 'bars' as const,
			overflow: wrap ? ('wrap' as const) : ('scroll' as const),
			lineDiffType: highlight ? ('word-alt' as const) : ('none' as const),
			hunkSeparators: 'line-info' as const,
			disableFileHeader: true,
			expandUnchanged: fullContext,
			unsafeCSS: DIFF_VIEW_UNSAFE_CSS,
		}),
		[dark, split, wrap, highlight, fullContext, themes],
	)
	// Which file the person asked to see in full; a different file is gated again.
	const [forcedPath, setForcedPath] = useState<string | null>(null)
	const verdict = useMemo(
		() =>
			body.state === 'ready' && !body.binary && file.status !== 'binary'
				? richDiffVerdict({
						before: body.before,
						after: body.after,
						added: file.added,
						removed: file.removed,
					})
				: ({ rich: true } as const),
		[body, file.added, file.removed, file.status],
	)
	const jump = useContext(LineFeedback)?.jump?.reference
	const reopening = jump?.path === file.path && jump.comparison === comparison
	const gated = !verdict.rich && forcedPath !== file.path && !reopening
	// Find reads what stands on screen: the patch, or the whole file once it was asked for.
	const report = useContext(ShownInFull)
	const inFull = !verdict.rich && !gated
	useEffect(() => {
		if (!inFull) return
		report?.(file.path, true)
		return () => report?.(file.path, false)
	}, [report, inFull, file.path])
	// Only built once the gate trips: parsing a huge file is the cost the gate avoids.
	const patch = useMemo(
		() =>
			gated && body.state === 'ready' ? patchOf(file, body.before ?? '', body.after ?? '') : '',
		[gated, body, file],
	)
	return (
		<div className="changes-diff-body">
			{body.state === 'loading' ? (
				<PaneMessage>Reading the file…</PaneMessage>
			) : body.state === 'error' ? (
				<p className="changes-message" role="alert">
					{body.message}
				</p>
			) : body.picture ? (
				<PictureSides path={file.path} picture={body.picture} />
			) : body.binary && body.truncated && isPicturePath(file.path) ? (
				<PaneMessage>This file is too large to show here.</PaneMessage>
			) : body.binary || file.status === 'binary' ? (
				<PaneMessage>This file is binary, so there is no text to compare.</PaneMessage>
			) : file.whitespaceOnly ? (
				<PaneMessage>Only whitespace changed in this file.</PaneMessage>
			) : (
				<>
					{body.truncated && (
						<PaneMessage>
							This file is too large to show in full; only part of it is compared.
						</PaneMessage>
					)}
					{file.cut && <p className="changes-note changes-cut-note">{CUT_NOTE}</p>}
					{file.partial && (
						<p className="changes-note">Some edits to this file have no diff to show.</p>
					)}
					{file.noDiff ? (
						<PaneMessage>No diff is available for this change.</PaneMessage>
					) : gated && !verdict.rich ? (
						<>
							<p className="changes-note changes-gate-note">
								<span>{gateNotice(verdict)}</span>
								<button
									type="button"
									className="changes-gate-button"
									onClick={() => setForcedPath(file.path)}
								>
									Show full diff anyway
								</button>
							</p>
							<pre className="changes-plain-patch" data-wrap={wrap || undefined}>
								{patch}
							</pre>
						</>
					) : file.edits && file.edits.length > 1 ? (
						file.edits.map((edit, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: edits have no id and keep their order
							<section key={index} className="changes-edit" data-edit={index + 1}>
								<p className="changes-edit-head">
									<span>
										Edit {index + 1} of {file.edits?.length}
									</span>
									<span className="changes-added">+{formatLineCount(edit.added)}</span>
									<span className="changes-removed">−{formatLineCount(edit.removed)}</span>
									{edit.cut && <span className="changes-cut-note">{CUT_NOTE}</span>}
								</p>
								<SelectableDiff
									path={file.path}
									before={edit.before}
									after={edit.after}
									options={options}
									comparison={comparison}
									edit={index}
								/>
							</section>
						))
					) : (
						<SelectableDiff
							key={file.path}
							path={file.path}
							oldPath={file.oldPath}
							before={body.before ?? ''}
							after={body.after ?? ''}
							options={options}
							comparison={comparison}
							hunks={body.hunks}
							blocks={blocks}
						/>
					)}
				</>
			)}
		</div>
	)
}
