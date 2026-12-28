/**
 * The pull request's unresolved review threads under their lines in Changes, with Reply and Resolve.
 * The words in them are other people's and are drawn as plain text. Nothing goes to GitHub except on
 * the person's press.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { plainErrorText } from '../shared/plain-error.js'
import type {
	PrActionRequest,
	PrActionResult,
	PrReviewView,
	ReviewThreadView,
} from '../shared/pr-review-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import type { PrPanelControl } from './composer-pr-panel.js'
import { type DiffNoteGroup, DiffNotesProvider } from './diff-notes.js'
import { keptDrafts } from './kept-drafts.js'
import { Button } from './ui/button.js'
import { Textarea } from './ui/textarea.js'
import { noteProjectCommit, useProjectMoves } from './use-pull-request.js'

/** What the pull request panel reads and changes; absent where it cannot be read. */
export function prPanelControl(
	api: Pick<DesktopApi, 'projectPrReview' | 'projectPrAction' | 'prWatch' | 'setPrWatch'>,
	projectId: string | undefined,
	openLink: (url: string) => void,
	/** The conversation a watch would write to. */
	sessionId?: string,
): PrPanelControl | undefined {
	const read = api.projectPrReview
	const act = api.projectPrAction
	const watched = api.prWatch
	const setWatched = api.setPrWatch
	if (!projectId || !read) return undefined
	return {
		...(sessionId && watched && setWatched
			? {
					watch: {
						read: (number) => watched(sessionId, number),
						set: (change) => setWatched(sessionId, { projectId, ...change }),
					},
				}
			: {}),
		read: () => read(projectId),
		openLink,
		stale: () => noteProjectCommit(projectId),
		...(act
			? {
					act: (request: PrActionRequest) => act(projectId, request),
					changed: () => noteProjectCommit(projectId),
				}
			: {}),
	}
}

/** A thread that can be drawn at a line: it has one, and the lines have not changed since. */
export type PlacedThread = ReviewThreadView & {
	id: string
	path: string
	line: number
}

export function placedThreads(review: PrReviewView | undefined): PlacedThread[] {
	if (!review?.ok) return []
	// Changes names files from the project's folder; GitHub from the repository's.
	const prefix = review.prefix ?? ''
	return review.threads.flatMap((thread) =>
		thread.id && thread.path?.startsWith(prefix) && thread.line !== undefined && !thread.outdated
			? [{ ...thread, path: thread.path.slice(prefix.length) } as PlacedThread]
			: [],
	)
}

interface Writing {
	open: boolean
	text: string
	sending?: true
	refused?: string
}

/** The replies being written, by thread: they outlive the Changes pane and another conversation. */
export const threadReplies = keptDrafts<Writing>('A reply on a review comment', (writing) =>
	Boolean(writing.text.trim()),
)

function ThreadNote({
	thread,
	resolved,
	writing,
	busy,
	refused,
	onWrite,
	onReply,
	onResolve,
	onOpen,
}: {
	thread: PlacedThread
	resolved: boolean
	writing: Writing | undefined
	/** A resolve or unresolve of this thread is on its way. */
	busy: boolean
	refused: string | undefined
	onWrite: (next: Writing | undefined) => void
	onReply: (() => void) | undefined
	onResolve: (() => void) | undefined
	onOpen: (() => void) | undefined
}) {
	const [first] = thread.comments
	// The field takes the focus when the person asks for it, not when it is only shown again.
	const asked = useRef(false)
	const send = () => {
		if (writing?.text.trim() && !writing.sending) onReply?.()
	}
	return (
		<div className="diff-note" data-diff-note={thread.id}>
			<div className="diff-note-head">
				<strong>{first?.author}</strong>
				<span>Line {thread.line}</span>
				{resolved && <span className="diff-note-status">Resolved</span>}
				{onOpen && (
					<Button variant="link" size="xs" onClick={onOpen}>
						View
					</Button>
				)}
			</div>
			{thread.comments.map((comment, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a thread's comments keep their order.
				<p key={index} className="diff-note-text">
					{index > 0 && <strong>{comment.author}: </strong>}
					{comment.body}
				</p>
			))}
			{writing?.open ? (
				<>
					<Textarea
						aria-label="Reply"
						placeholder="Write a reply…"
						rows={2}
						autoFocus={asked.current}
						value={writing.text}
						readOnly={writing.sending}
						onChange={(event) => onWrite({ open: true, text: event.target.value })}
						onKeyDown={(event) => {
							if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
								event.preventDefault()
								send()
							} else if (event.key === 'Escape') {
								event.stopPropagation()
								if (!writing.sending) onWrite({ ...writing, open: false })
							}
						}}
					/>
					{writing.refused && (
						<p className="diff-note-refused" role="alert">
							{writing.refused}
						</p>
					)}
					<div className="diff-note-actions">
						<Button
							variant="ghost"
							size="xs"
							disabled={writing.sending}
							onClick={() => onWrite(undefined)}
						>
							Cancel
						</Button>
						<Button size="xs" disabled={writing.sending || !writing.text.trim()} onClick={send}>
							{writing.sending ? 'Sending…' : 'Reply'}
						</Button>
					</div>
				</>
			) : (
				(onReply || onResolve) && (
					<div className="diff-note-actions">
						{onReply && (
							<Button
								variant="ghost"
								size="xs"
								onClick={() => {
									asked.current = true
									onWrite({ open: true, text: writing?.text ?? '' })
								}}
							>
								Reply
							</Button>
						)}
						{onResolve && (
							<Button variant="outline" size="xs" disabled={busy} onClick={onResolve}>
								{resolved ? (busy ? 'Unresolving…' : 'Unresolve') : busy ? 'Resolving…' : 'Resolve'}
							</Button>
						)}
					</div>
				)
			)}
			{refused && (
				<p className="diff-note-refused" role="alert">
					{refused}
				</p>
			)}
		</div>
	)
}

/**
 * Reads the threads for the diffs below. A thread resolved here stays where it was, marked, so it
 * can be taken back.
 */
export function PrThreadsProvider({
	projectId,
	number,
	control,
	children,
}: {
	projectId: string | undefined
	/** The branch's pull request; without one nothing is read. */
	number: number | undefined
	control: PrPanelControl | undefined
	children: ReactNode
}) {
	const [found, setFound] = useState<{
		key: string
		threads: PlacedThread[]
		base?: string
	}>()
	const [resolved, setResolved] = useState<ReadonlyMap<string, PlacedThread>>(new Map())
	const writing = threadReplies.use()
	const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
	const [refused, setRefused] = useState<Readonly<Record<string, string>>>({})
	const [again, setAgain] = useState(0)
	const moves = useProjectMoves(projectId)
	const key = projectId && number !== undefined ? `${projectId}#${number}` : ''
	const reader = useRef(control)
	reader.current = control
	// An answer that comes back after the pull request changed is about the other one.
	const now = useRef(key)
	now.current = key
	// biome-ignore lint/correctness/useExhaustiveDependencies: a commit or a reply asks again.
	useEffect(() => {
		if (!key || !reader.current) return
		let dropped = false
		reader.current.read().then(
			(review) => {
				// A read that failed keeps what was shown; the panel by the box says why it failed.
				if (dropped || !review.ok || review.number !== number) return
				const fresh = placedThreads(review)
				setFound({
					key,
					threads: fresh,
					...(review.standing ? { base: review.standing.base } : {}),
				})
				// One GitHub lists again was opened again.
				setResolved((all) => {
					if (!fresh.some((thread) => all.has(thread.id))) return all
					const next = new Map(all)
					for (const thread of fresh) next.delete(thread.id)
					return next
				})
			},
			() => {},
		)
		return () => {
			dropped = true
		}
	}, [key, moves, again])
	// What was resolved belongs to the pull request it was on.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key is what empties them.
	useEffect(() => {
		setResolved(new Map())
		setRefused({})
	}, [key])
	const threads = found?.key === key ? found.threads : []
	const base = found?.key === key ? found.base : undefined
	const write = (id: string, next: Writing | undefined) => threadReplies.set(id, next)
	const act = control?.act
	const ask = async (request: PrActionRequest): Promise<PrActionResult> => {
		try {
			return await (act as NonNullable<typeof act>)(request)
		} catch (error) {
			return {
				ok: false,
				reason: plainErrorText(error, 'change the pull request'),
			}
		}
	}
	const reply = async (thread: PlacedThread) => {
		const draft = threadReplies.all().get(thread.id)
		if (!draft || draft.sending || number === undefined) return
		write(thread.id, { open: true, text: draft.text, sending: true })
		const result = await ask({
			number,
			action: 'reply',
			threadId: thread.id,
			body: draft.text,
		})
		if (!result.ok)
			return write(thread.id, {
				open: true,
				text: draft.text,
				refused: result.reason,
			})
		write(thread.id, undefined)
		setAgain((value) => value + 1)
	}
	const resolve = async (thread: PlacedThread, on: boolean) => {
		if (number === undefined) return
		const mark = (value: boolean) =>
			setBusy((all) => {
				const next = new Set(all)
				if (value) next.add(thread.id)
				else next.delete(thread.id)
				return next
			})
		mark(true)
		setRefused(({ [thread.id]: _, ...rest }) => rest)
		const result = await ask({
			number,
			action: on ? 'resolve' : 'unresolve',
			threadId: thread.id,
		})
		mark(false)
		if (now.current !== key) return
		if (!result.ok) return setRefused((all) => ({ ...all, [thread.id]: result.reason }))
		setResolved((all) => {
			const next = new Map(all)
			if (on) next.set(thread.id, thread)
			else next.delete(thread.id)
			return next
		})
		if (!on) setAgain((value) => value + 1)
	}
	// GitHub leaves a resolved thread out of the next read; the one resolved here is kept beside it.
	const all = [
		...threads,
		...[...resolved.values()].filter((kept) => !threads.some((item) => item.id === kept.id)),
	]
	const notes = key
		? all.map((thread) => {
				const done = resolved.has(thread.id)
				return {
					key: thread.id,
					path: thread.path,
					side: thread.side ?? ('new' as const),
					line: thread.line,
					settled: done,
					// A line the pull request removed is on the old side only against its base branch.
					shows: (comparison: string, defaultBranch?: string | null) => {
						// "All" compares with the default branch.
						const against =
							comparison === 'all' && defaultBranch ? `branch ${defaultBranch}` : comparison
						return thread.side === 'old'
							? against === `branch ${base}` || against === `branch origin/${base}`
							: !against.startsWith('commit ')
					},
					render: () => (
						<ThreadNote
							key={thread.id}
							thread={thread}
							resolved={done}
							writing={writing.get(thread.id)}
							busy={busy.has(thread.id)}
							refused={refused[thread.id]}
							onWrite={(next) => write(thread.id, next)}
							onReply={act && !done ? () => void reply(thread) : undefined}
							onResolve={act ? () => void resolve(thread, !done) : undefined}
							onOpen={
								thread.url && control ? () => control.openLink(thread.url as string) : undefined
							}
						/>
					),
				}
			})
		: []
	const open = notes.filter((note) => !resolved.has(note.key)).length
	const group: DiffNoteGroup | undefined = notes.length
		? {
				id: 'threads',
				notes,
				says: () => `${open} unresolved`,
				previous: 'Previous comment',
				next: 'Next comment',
			}
		: undefined
	return <DiffNotesProvider group={group}>{children}</DiffNotesProvider>
}
