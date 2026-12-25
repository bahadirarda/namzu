import { useContext, useState } from 'react'
import type { ThreadState, TimelineEntry } from '../shared/projection.js'
import {
	ThreadCardsContext,
	type ThreadSuggestionState,
	ThreadSuggestionsContext,
} from './activity-actions.js'
import { CheckIcon } from './icons.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import './thread-cards.css'

export interface SuggestedThread {
	title: string
	summary?: string
}

/** A call that suggested threads, as its card needs it. */
export interface Suggestion {
	entry: TimelineEntry
	id: string
	items: readonly SuggestedThread[]
}

/** How two titles are compared: the model may start "Fix the footer" as "fix the footer". */
const fold = (title: string) => title.replace(/\s+/g, ' ').trim().toLocaleLowerCase()

export function suggestionsIn(
	entries: readonly TimelineEntry[],
	thread: Pick<ThreadState, 'tools'>,
): Suggestion[] {
	const found: Suggestion[] = []
	for (const entry of entries) {
		if (entry.kind !== 'tool') continue
		const tool = thread.tools[entry.id]
		if (tool?.status !== 'completed' || tool.facts?.kind !== 'thread_suggestions') continue
		found.push({ entry, id: entry.id, items: tool.facts.items })
	}
	return found
}

/** Which suggestion is the newest, and what was started after each. */
export function suggestionState(
	thread: Pick<ThreadState, 'tools' | 'timeline' | 'running'>,
): ThreadSuggestionState {
	let latest: string | undefined
	const started = new Map<string, Set<string>>()
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool') continue
		const tool = thread.tools[entry.id]
		if (tool?.status !== 'completed') continue
		if (tool.facts?.kind === 'thread_suggestions') {
			latest = entry.id
			started.set(entry.id, new Set())
		} else if (tool.facts?.kind === 'thread') {
			const title = fold(tool.facts.title)
			for (const titles of started.values()) titles.add(title)
		}
	}
	return { ...(latest ? { latest } : {}), started, running: thread.running }
}

/** The threads a reply suggested, each with a way to start it. Nothing starts until it is pressed. */
export function ThreadSuggestions({ id, items }: Pick<Suggestion, 'id' | 'items'>) {
	const actions = useContext(ThreadCardsContext)
	const state = useContext(ThreadSuggestionsContext)
	const [asked, setAsked] = useState<readonly string[]>([])
	const [sending, setSending] = useState(false)
	const [problem, setProblem] = useState<string>()
	if (!actions || !state) return null
	const current = state.latest === id
	const started = (title: string) => state.started.get(id)?.has(fold(title)) === true
	const busy = sending || state.running
	const open = items.filter((item) => !started(item.title))
	const start = async (titles: readonly string[]) => {
		if (busy) return
		setProblem(undefined)
		setAsked(titles)
		setSending(true)
		const quoted = titles.map((title) => `“${title}”`).join(', ')
		try {
			const one = titles.length === 1
			await actions.start(
				one ? `Start the suggested thread ${quoted}.` : `Start these suggested threads: ${quoted}.`,
				one,
			)
		} catch (error) {
			setAsked([])
			setProblem(plainErrorText(error, 'start the thread'))
		} finally {
			setSending(false)
		}
	}
	const wait = state.running ? 'Wait for the reply to finish' : undefined
	return (
		<section className="thread-suggestions" aria-label="Suggested threads" data-thread-suggestions>
			<ul>
				{items.map((item) => {
					const done = started(item.title)
					const starting = !done && busy && asked.includes(item.title)
					return (
						<li key={item.title}>
							<span className="thread-suggestion-words">
								<span className="thread-suggestion-title">{item.title}</span>
								{item.summary && <span className="thread-suggestion-summary">{item.summary}</span>}
							</span>
							{done ? (
								<span className="thread-suggestion-done">
									<CheckIcon aria-hidden="true" />
									Started
								</span>
							) : (
								current && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={busy}
										title={wait}
										aria-label={`${starting ? 'Starting' : 'Start'} thread ${item.title}`}
										onClick={() => void start([item.title])}
									>
										{starting ? 'Starting' : 'Start thread'}
									</Button>
								)
							)}
						</li>
					)
				})}
			</ul>
			{current && open.length > 1 && (
				<Button
					type="button"
					size="sm"
					className="thread-suggestions-all"
					disabled={busy}
					title={wait}
					onClick={() => void start(open.map((item) => item.title))}
				>
					Start {open.length} threads
				</Button>
			)}
			{!current && open.length > 0 && (
				<p className="thread-suggestions-note">A newer suggestion below replaced this one.</p>
			)}
			{problem && (
				<p role="alert" className="notice">
					{problem}
				</p>
			)}
		</section>
	)
}
