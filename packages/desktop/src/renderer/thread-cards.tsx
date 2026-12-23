import { useContext, useEffect, useState } from 'react'
import {
	STATUS_WORDS,
	type ThreadRow,
	limitWords,
	threadResolved,
	threadUnread,
} from '../shared/project-threads.js'
import type { ThreadState, TimelineEntry } from '../shared/projection.js'
import { type ThreadCardActions, ThreadCardsContext } from './activity-actions.js'
import { CheckIcon } from './icons.js'
import { middleEllipsis } from './path-display.js'
import { plainErrorText } from './plain-error.js'
import { threadNamed, useThreadRows } from './thread-rows-store.js'
import { transcriptOutcome } from './transcript-layout.js'
import { Button } from './ui/button.js'
import './project-threads-panel.css'
import './thread-cards.css'

/** A call that started a thread, as its card needs it. */
export interface StartedThread {
	entry: TimelineEntry
	name: string
	title: string
}

/** The calls of a stretch of work that started a thread and said which. */
export function startedThreads(
	entries: readonly TimelineEntry[],
	thread: Pick<ThreadState, 'tools'>,
): StartedThread[] {
	const found: StartedThread[] = []
	for (const entry of entries) {
		if (entry.kind !== 'tool') continue
		const tool = thread.tools[entry.id]
		if (tool?.status !== 'completed' || tool.facts?.kind !== 'thread') continue
		found.push({ entry, name: tool.facts.name, title: tool.facts.title })
	}
	return found
}

/**
 * The one thread the turn of this message started, by its name: undefined until that turn has ended
 * well, since it may still start another; null when there is none to open (none, two or more, or a
 * turn that was stopped or failed).
 */
export function threadStartedBy(
	thread: Pick<ThreadState, 'messages' | 'timeline' | 'tools' | 'turns' | 'turn'>,
	messageId: string,
): string | null | undefined {
	const asked = thread.timeline.find(
		(entry) => entry.kind === 'message' && thread.messages[entry.index]?.messageId === messageId,
	)
	if (!asked) return undefined
	const names = new Set(
		startedThreads(
			thread.timeline.filter((entry) => entry.turn === asked.turn),
			thread,
		).map((started) => started.name),
	)
	const end = thread.turns[asked.turn]?.stopReason
	if (names.size > 1) return null
	if (end === undefined) return thread.turn > asked.turn ? null : undefined
	const [name] = names
	return transcriptOutcome(end) === 'completed' && name !== undefined ? name : null
}

/**
 * Watches for the thread a press of Start asked for, and says once when its card can be opened, or
 * with nothing that there is none to open. It draws nothing.
 */
export function AwaitStartedThread({
	api,
	owner,
	projectId,
	thread,
	messageId,
	onSettled,
}: {
	api: ThreadCardActions['api']
	owner: string
	projectId: string
	thread: Parameters<typeof threadStartedBy>[0]
	/** The message the press sent. */
	messageId: string
	onSettled: (row: ThreadRow | undefined) => void
}) {
	const { rows, refresh } = useThreadRows(api, owner, projectId)
	const name = threadStartedBy(thread, messageId)
	const row = name ? threadNamed(rows, name) : undefined
	useEffect(() => {
		if (name) void refresh()
	}, [name, refresh])
	useEffect(() => {
		// A thread that needs the person is answered in the chat: its card says so. One that has to
		// wait has nothing to show, and must not open by itself long after the press.
		if (
			name === null ||
			row?.status === 'needs-you' ||
			row?.status === 'waiting-limit' ||
			row?.waiting
		)
			onSettled(undefined)
		else if (row?.openable) onSettled(row)
	})
	return null
}

/** The words on a thread's state mark, the same on its card and in the Threads tab. */
export function threadStateWords(row: ThreadRow): string {
	if (row.status === 'waiting-limit') return limitWords(row)
	if (row.waiting) return 'Waiting'
	return STATUS_WORDS[row.status]
}

/** The threads a request started, under it: what each is called, where it stands and what it does. */
export function ThreadCards({ threads }: { threads: readonly StartedThread[] }) {
	const actions = useContext(ThreadCardsContext)
	return actions ? <Cards actions={actions} threads={threads} /> : null
}

function Cards({
	actions,
	threads,
}: {
	actions: ThreadCardActions
	threads: readonly StartedThread[]
}) {
	const { rows, known, failure, marks, mark, refresh } = useThreadRows(
		actions.api,
		actions.overviewId,
		actions.projectId,
	)
	const [problem, setProblem] = useState<string>()
	// A thread just started may be newer than the last read: nothing is said to be missing until the
	// list was read again after its card appeared.
	const [readFor, setReadFor] = useState(0)
	const count = threads.length
	useEffect(() => {
		let current = true
		void refresh().then(() => current && setReadFor(count))
		return () => {
			current = false
		}
	}, [refresh, count])
	const reopen = async (name: string) => {
		setProblem(undefined)
		try {
			await mark(name, { resolved: false })
		} catch (error) {
			setProblem(plainErrorText(error, 'reopen the thread'))
		}
	}
	return (
		<>
			<ul className="thread-cards" aria-label="Threads started here" data-thread-cards>
				{threads.map((started) => {
					const row = threadNamed(rows, started.name)
					return (
						<Card
							key={started.name}
							started={started}
							row={row}
							missing={readFor === count && known && failure === undefined}
							unread={row !== undefined && threadUnread(row, marks)}
							resolved={row !== undefined && threadResolved(row, marks)}
							onOpen={(open) =>
								open.status === 'needs-you' ? actions.answer(open.id) : actions.open(open)
							}
							onReopen={() => void reopen(started.name)}
						/>
					)
				})}
			</ul>
			{problem && (
				<p role="alert" className="notice">
					{problem}
				</p>
			)}
		</>
	)
}

function Card({
	started,
	row,
	missing,
	unread,
	resolved,
	onOpen,
	onReopen,
}: {
	started: StartedThread
	row: ThreadRow | undefined
	/** The list was read and this thread is not in it. */
	missing: boolean
	/** It finished since the person last looked. */
	unread: boolean
	/** The person put it away: one line with a way back. */
	resolved: boolean
	onOpen: (row: ThreadRow) => void
	onReopen: () => void
}) {
	const title = row?.title ?? started.title
	const openable = Boolean(row?.openable)
	const state = resolved
		? 'Resolved'
		: row
			? threadStateWords(row)
			: missing
				? 'No longer listed'
				: undefined
	const step = resolved ? undefined : row?.step
	// A thread at work is told by its dot and by what it does, not by a word for it.
	const shownState =
		state === STATUS_WORDS.working || state === STATUS_WORDS.queued ? undefined : state
	const atWork =
		!resolved && (row?.status === 'working' || (row?.status === 'queued' && !row.waiting))
	// At work, and not read yet, the card keeps one line for the step from the start, so it does not
	// change height as the steps come.
	const oneLine = atWork || (!resolved && !row && !missing)
	return (
		<li
			className="thread-row thread-card"
			data-thread-status={row?.status}
			data-unread={unread || undefined}
			data-resolved={resolved || undefined}
			data-at-work={atWork || undefined}
			data-one-line={oneLine || undefined}
			data-thread-card
		>
			<button
				type="button"
				className="thread-row-main"
				onClick={row && openable ? () => onOpen(row) : undefined}
				aria-disabled={openable ? undefined : true}
				aria-label={[
					openable ? `Open thread ${title}` : title,
					unread ? 'New messages' : undefined,
					!resolved && row?.branch ? `Own copy on ${row.branch}` : undefined,
					state,
					step,
				]
					.filter(Boolean)
					.join('. ')}
			>
				<span className="thread-row-top">
					{resolved ? (
						<CheckIcon aria-hidden="true" className="thread-row-check" />
					) : (
						<span className="thread-row-dot" aria-hidden="true" />
					)}
					<span className="thread-row-title" dir="auto">
						{title}
					</span>
					{unread && (
						<span className="thread-row-tag" data-tag="unread">
							New messages
						</span>
					)}
					{!resolved && row?.branch && (
						<span className="thread-row-tag" title={`Worked in its own copy, on ${row.branch}`}>
							own copy · {middleEllipsis(row.branch, 24)}
						</span>
					)}
					{shownState && (
						<span className="thread-row-tag" data-tag="state">
							{shownState}
						</span>
					)}
				</span>
				{(step || oneLine) && <span className="thread-row-step">{step}</span>}
			</button>
			{resolved && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="thread-card-reopen"
					aria-label={`Reopen ${title}`}
					onClick={onReopen}
				>
					Reopen
				</Button>
			)}
		</li>
	)
}
