import { useContext } from 'react'
import { STATUS_WORDS, type ThreadRow, limitWords } from '../shared/project-threads.js'
import type { ThreadState, TimelineEntry } from '../shared/projection.js'
import { type ThreadCardActions, ThreadCardsContext } from './activity-actions.js'
import { threadNamed, useThreadRows } from './thread-rows-store.js'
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
	const { rows, known, failure } = useThreadRows(actions.api, actions.overviewId)
	return (
		<ul className="thread-cards" aria-label="Threads started here" data-thread-cards>
			{threads.map((started) => (
				<Card
					key={started.name}
					started={started}
					row={threadNamed(rows, started.name)}
					missing={known && failure === undefined}
					onOpen={(row) => (row.status === 'needs-you' ? actions.answer() : actions.open(row))}
				/>
			))}
		</ul>
	)
}

function Card({
	started,
	row,
	missing,
	onOpen,
}: {
	started: StartedThread
	row: ThreadRow | undefined
	/** The list was read and this thread is not in it. */
	missing: boolean
	onOpen: (row: ThreadRow) => void
}) {
	const title = row?.title ?? started.title
	const openable = Boolean(row?.openable)
	const state = row ? threadStateWords(row) : missing ? 'No longer listed' : undefined
	return (
		<li className="thread-row thread-card" data-thread-status={row?.status} data-thread-card>
			<button
				type="button"
				className="thread-row-main"
				onClick={row && openable ? () => onOpen(row) : undefined}
				aria-disabled={openable ? undefined : true}
				aria-label={[openable ? `Open thread ${title}` : title, state, row?.step]
					.filter(Boolean)
					.join('. ')}
			>
				<span className="thread-row-top">
					<span className="thread-row-dot" aria-hidden="true" />
					<span className="thread-row-title">{title}</span>
					{state && (
						<span className="thread-row-tag" data-tag="state">
							{state}
						</span>
					)}
				</span>
				{row?.step && <span className="thread-row-step">{row.step}</span>}
			</button>
		</li>
	)
}
