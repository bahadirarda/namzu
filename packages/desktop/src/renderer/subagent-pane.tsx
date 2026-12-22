import { type ReactNode, memo, useCallback, useEffect, useRef, useState } from 'react'
import { restoreHistoryWork } from '../shared/history-work.js'
import { emptyThread } from '../shared/projection.js'
import type { AgentTranscriptPage } from '../shared/protocol.js'
import { CompactComposer } from './compact-composer.js'
import { ChevronDownIcon, ChevronLeftIcon, Maximize2Icon, XIcon } from './icons.js'
import { Message, MessageContent } from './message.js'
import { PersonText } from './person-text.js'
import {
	asWorking,
	composerState,
	footerText,
	linesHolding,
	steady,
	stoppedLabel,
} from './subagent-pane-model.js'
import { ThreadCopies } from './thread-copies.js'
import { Transcript } from './transcript.js'
import { Button } from './ui/button.js'

/** What a thread of a project puts in the panel in place of an agent's own header and box. */
export interface ThreadPaneParts {
	/** Buttons beside the title: resolve, reopen. */
	actions?: ReactNode
	/** Whether the person can write now; the line says where the thread stands or why not. */
	open: boolean
	note?: ReactNode
}

export interface SubagentChoice {
	child: string
	title: string
	running: boolean
}

/** The panel beside the conversation for one subagent: what it was asked, what it did, and a box to write to it while it works. */
export function SubagentPane({
	title,
	read,
	send,
	close,
	back,
	backLabel,
	expanded,
	onToggleExpanded,
	choices,
	activeChild,
	onChoose,
	thread,
}: {
	title: string
	read: (cursor?: number) => Promise<AgentTranscriptPage>
	/** Absent when the engine cannot take a message to an agent: the panel is then read-only. */
	send?: (message: string) => Promise<unknown>
	close: () => void
	back?: () => void
	/** Words for the way back; with them the button reads as text, not as an arrow. */
	backLabel?: string
	expanded?: boolean
	onToggleExpanded?: () => void
	choices?: readonly SubagentChoice[]
	activeChild?: string
	onChoose?: (child: string) => void
	thread?: ThreadPaneParts
}) {
	const [pages, setPages] = useState<Map<number, AgentTranscriptPage>>(() => new Map())
	const [error, setError] = useState(false)
	const [cursor, setCursor] = useState(0)
	const [queued, setQueued] = useState<{ text: string; seen: number }[]>([])
	const [sending, setSending] = useState<{ id: number; text: string }[]>([])
	const sends = useRef(0)
	const [refreshKey, setRefreshKey] = useState(0)
	const first = pages.get(0)
	const last = pages.get(cursor)

	// biome-ignore lint/correctness/useExhaustiveDependencies: a send asks for one more read at once.
	useEffect(() => {
		let closed = false
		let timer: ReturnType<typeof setTimeout> | undefined
		const refresh = async () => {
			try {
				// The first page carries the totals and whether the agent works, so it is read every time,
				// next to the page the person has scrolled to.
				const wanted = cursor === 0 ? [0] : [0, cursor]
				const read_ = await Promise.all(wanted.map((at) => read(at)))
				if (closed) return
				setError(false)
				setPages((old) => {
					const next = new Map(old)
					wanted.forEach((at, index) => {
						const page = read_[index]
						if (page) next.set(at, steady(old.get(at), page))
					})
					return next
				})
				// A finished agent is looked at less often: the conversation's own agent may start it again.
				timer = setTimeout(() => void refresh(), read_[0]?.running ? 1000 : 3000)
			} catch {
				if (!closed) setError(true)
			}
		}
		void refresh()
		return () => {
			closed = true
			clearTimeout(timer)
		}
	}, [cursor, read, refreshKey])

	// A message is confirmed once the agent's own transcript has one more line that holds it than it
	// had when the message was sent (the task and earlier lines may hold the same words).
	useEffect(() => {
		if (queued.length === 0) return
		const written = [...pages.values()].flatMap((page) =>
			page.messages.filter((message) => message.role === 'user').map((message) => message.text),
		)
		setQueued((old) => {
			const rest = old.filter((entry) => linesHolding(written, entry.text) <= entry.seen)
			return rest.length === old.length ? old : rest
		})
	}, [pages, queued.length])

	const submit = useCallback(
		async (text: string) => {
			if (!send) return
			const seen = linesHolding(
				[...pages.values()].flatMap((page) =>
					page.messages.filter((message) => message.role === 'user').map((message) => message.text),
				),
				text,
			)
			// It is shown at once, and called queued only once the engine has taken it.
			const id = ++sends.current
			setSending((old) => [...old, { id, text }])
			try {
				await send(text)
			} finally {
				setSending((old) => old.filter((entry) => entry.id !== id))
			}
			setQueued((old) => [...old, { text, seen }])
			setRefreshKey((key) => key + 1)
		},
		[send, pages],
	)

	return (
		<SubagentPaneView
			title={title}
			pages={pages}
			error={error}
			queued={queued.map((entry) => entry.text)}
			sending={sending.map((entry) => entry.text)}
			cursor={cursor}
			setCursor={setCursor}
			canSend={Boolean(send)}
			submit={submit}
			close={close}
			back={back}
			backLabel={backLabel}
			expanded={expanded}
			onToggleExpanded={onToggleExpanded}
			choices={choices}
			activeChild={activeChild}
			onChoose={onChoose}
			thread={thread}
		/>
	)
}

/** The page's reading: two pages with the same held messages and work are drawn once. */
function samePageReading(
	a: { page: AgentTranscriptPage; offset: number; working: boolean },
	b: { page: AgentTranscriptPage; offset: number; working: boolean },
) {
	return (
		a.offset === b.offset &&
		a.working === b.working &&
		a.page.messages === b.page.messages &&
		a.page.work === b.page.work &&
		a.page.task === b.page.task &&
		a.page.threadTask === b.page.threadTask
	)
}

const PageTranscript = memo(function PageTranscript({
	page,
	offset,
	working,
}: {
	page: AgentTranscriptPage
	offset: number
	/** The agent is still writing this page: its last turn has not ended, so it is not read as a stopped one. */
	working: boolean
}) {
	const saved = restoreHistoryWork(emptyThread(), withoutTaskText(page, offset), page.work)
	return <Transcript thread={working ? asWorking(saved) : saved} dateSeparators={false} />
}, samePageReading)

/**
 * The task is the bubble at the top, so the transcript's own copy of it is emptied (an empty message
 * is not drawn) while it stays in the list, because the agent's steps hang on it.
 */
function withoutTaskText(page: AgentTranscriptPage, offset: number) {
	const [head, ...rest] = page.messages
	return offset === 0 &&
		page.task &&
		head?.role === 'user' &&
		page.task.startsWith(head.text.slice(0, 200))
		? [{ ...head, text: '' }, ...rest]
		: page.messages
}

/**
 * The task at the top. A thread's first message holds Namzu's framing and team notes around what the
 * project chat wrote; only that task shows, named for what it is, and a small control shows the whole
 * brief. Any other agent's task is drawn as it is.
 */
function TaskBubble({ task, threadTask }: { task: string; threadTask?: string | undefined }) {
	const [full, setFull] = useState(false)
	const own = threadTask
	if (own === undefined)
		return (
			<Message from="user" className="subagent-pane-task">
				<MessageContent text={task} />
			</Message>
		)
	return (
		<>
			<p className="subagent-pane-task-label" data-thread-task-label>
				Task from the project conversation
			</p>
			<Message from="user" className="subagent-pane-task" data-thread-task>
				<MessageContent text={full ? task : own} />
			</Message>
			<button
				type="button"
				className="subagent-pane-brief-toggle"
				aria-expanded={full}
				onClick={() => setFull((value) => !value)}
			>
				{full ? 'Show the task only' : 'Show the full brief'}
			</button>
		</>
	)
}

/** What the panel draws from what was read; no reading and no timers, so it can be drawn on its own. */
export function SubagentPaneView({
	title,
	pages,
	error,
	queued,
	sending = [],
	cursor,
	setCursor,
	canSend,
	submit,
	close,
	back,
	backLabel,
	expanded,
	onToggleExpanded,
	choices,
	activeChild,
	onChoose,
	thread,
}: {
	title: string
	pages: ReadonlyMap<number, AgentTranscriptPage>
	error: boolean
	queued: readonly string[]
	/** Messages on their way, which the engine has not taken yet. */
	sending?: readonly string[]
	cursor: number
	setCursor: (cursor: number) => void
	canSend: boolean
	submit: (text: string) => Promise<void>
	close: () => void
	back?: () => void
	backLabel?: string
	expanded?: boolean
	onToggleExpanded?: () => void
	choices?: readonly SubagentChoice[]
	activeChild?: string
	onChoose?: (child: string) => void
	thread?: ThreadPaneParts
}) {
	const [menu, setMenu] = useState(false)
	const first = pages.get(0)
	const last = pages.get(cursor)
	const running = first?.running === true || last?.running === true
	const state = composerState(first, { supported: canSend })
	const stats = first?.stats
	// The totals belong to a finished agent; while it works the working line is enough.
	const shownStats = running ? undefined : stats
	const stopped = first ? stoppedLabel(first) : undefined
	const others = choices && choices.length > 1 ? choices : undefined

	return (
		<section className="subagent-pane" aria-label="Subagent" data-expanded={expanded || undefined}>
			<header className="subagent-pane-header">
				{back &&
					(backLabel ? (
						<Button
							type="button"
							size="xs"
							variant="ghost"
							className="subagent-pane-back"
							data-thread-back
							onClick={back}
						>
							<ChevronLeftIcon aria-hidden="true" />
							{backLabel}
						</Button>
					) : (
						<Button type="button" size="icon-xs" variant="ghost" aria-label="Back" onClick={back}>
							<ChevronLeftIcon aria-hidden="true" />
						</Button>
					))}
				{others ? (
					<div className="subagent-pane-switcher">
						<Button
							type="button"
							size="xs"
							variant="ghost"
							aria-haspopup="true"
							aria-expanded={menu}
							onClick={() => setMenu((open) => !open)}
						>
							<span className="subagent-pane-title">{title}</span>
							<ChevronDownIcon aria-hidden="true" />
						</Button>
						{menu && (
							<ul className="subagent-pane-menu">
								{others.map((choice) => (
									<li key={choice.child}>
										<button
											type="button"
											aria-current={choice.child === activeChild || undefined}
											onClick={() => {
												setMenu(false)
												onChoose?.(choice.child)
											}}
										>
											<span
												className="subagent-pane-dot"
												data-running={choice.running || undefined}
											/>
											<span className="subagent-pane-title">{choice.title}</span>
											<span>{choice.running ? 'Working' : 'Done'}</span>
										</button>
									</li>
								))}
							</ul>
						)}
					</div>
				) : (
					<strong className="subagent-pane-title">{title}</strong>
				)}
				<span className="subagent-pane-spacer" />
				{thread?.actions}
				{onToggleExpanded && (
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						className="subagent-pane-widen"
						aria-label={expanded ? 'Make narrower' : 'Make wider'}
						aria-pressed={expanded}
						onClick={onToggleExpanded}
					>
						<Maximize2Icon aria-hidden="true" />
					</Button>
				)}
				<Button type="button" size="icon-xs" variant="ghost" aria-label="Close" onClick={close}>
					<XIcon aria-hidden="true" />
				</Button>
			</header>
			<div className="subagent-pane-body">
				{error && <p role="alert">Could not read this subagent’s work.</p>}
				{pages.size === 0 && !error && <p>Loading…</p>}
				{first?.task && <TaskBubble task={first.task} threadTask={first.threadTask} />}
				{first?.threadWords && (
					<Message from="user">
						<MessageContent text={first.threadWords} />
					</Message>
				)}
				{first?.model && (
					<p className="subagent-pane-model">
						<span>Model</span> {first.model}
					</p>
				)}
				{first?.copies && <ThreadCopies copies={first.copies} running={running} />}
				{[...pages].map(([offset, page]) => (
					<PageTranscript
						key={offset}
						page={page}
						offset={offset}
						working={running && offset === Math.max(...pages.keys())}
					/>
				))}
				{last?.nextCursor !== undefined && last.nextCursor !== cursor && (
					<button type="button" onClick={() => setCursor(last.nextCursor ?? cursor)}>
						More messages
					</button>
				)}
				{queued.map((text, index) => (
					<Message key={`${index}:${text}`} from="user" className="subagent-pane-queued">
						<MessageContent>
							<PersonText text={text} />
						</MessageContent>
						<span className="subagent-pane-queued-mark">Queued</span>
					</Message>
				))}
				{sending.map((text, index) => (
					<Message
						key={`sending:${index}:${text}`}
						from="user"
						className="subagent-pane-queued"
						data-sending=""
					>
						<MessageContent>
							<PersonText text={text} />
						</MessageContent>
						<span className="subagent-pane-queued-mark">Sending</span>
					</Message>
				))}
				{shownStats && (
					<p className="subagent-pane-footer">
						{stopped && <strong>{stopped} · </strong>}
						{footerText(shownStats)}
					</p>
				)}
			</div>
			{thread ? (
				thread.open && canSend ? (
					<CompactComposer
						label="Message this thread"
						placeholder="Message this thread"
						notice={thread.note}
						onSend={submit}
					/>
				) : (
					thread.note && <div className="subagent-pane-note">{thread.note}</div>
				)
			) : (
				state !== 'hidden' && (
					<CompactComposer
						label="Message this agent"
						placeholder="Message this agent"
						disabled={state === 'busy'}
						disabledReason="This agent is busy starting again. Try once it has begun."
						onSend={submit}
					/>
				)
			)}
		</section>
	)
}
