import {
	type ReactNode,
	memo,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { restoreHistoryWork } from '../shared/history-work.js'
import { emptyThread } from '../shared/projection.js'
import type { AgentTranscriptPage, ChatMessage } from '../shared/protocol.js'
import { CompactComposer } from './compact-composer.js'
import {
	ChevronDownIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	Maximize2Icon,
	XIcon,
} from './icons.js'
import { PromptCopy } from './message-actions.js'
import { Message, MessageContent, MessageFooter } from './message.js'
import type { PendingMessages } from './pending-messages.js'
import { type PendingActions, PendingTail } from './pending-tail.js'
import {
	type PaneSend,
	asWorking,
	composerState,
	footerText,
	paneSend,
	steady,
	stoppedLabel,
	unresolvedSends,
	workingSince,
} from './subagent-pane-model.js'
import { ThreadCopies } from './thread-copies.js'
import { Transcript } from './transcript.js'
import { SentHeadingContext } from './turn-heading.js'
import { Button } from './ui/button.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'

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
	draftKey,
	ofThread,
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
	/** Names the thread shown, for what is unsent in its box. */
	draftKey?: string
	/** The panel shows a thread of a project, whether or not it can be written to. */
	ofThread?: boolean
}) {
	const [pages, setPages] = useState<Map<number, AgentTranscriptPage>>(() => new Map())
	const [error, setError] = useState(false)
	const [cursor, setCursor] = useState(0)
	const [sends, setSends] = useState<readonly PaneSend[]>([])
	const sent = useRef(0)
	const [refreshKey, setRefreshKey] = useState(0)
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
				if (closed) return
				setError(true)
				// One failed read must not leave the panel as it stood: it is asked again.
				timer = setTimeout(() => void refresh(), 3000)
			}
		}
		void refresh()
		return () => {
			closed = true
			clearTimeout(timer)
		}
	}, [cursor, read, refreshKey])

	const submit = useCallback(
		async (text: string) => {
			if (!send) return
			// It is drawn at once, and called queued only once the engine has taken it.
			const entry = paneSend(++sent.current, text, pages, Date.now())
			setSends((old) => [...old, entry])
			try {
				await send(text)
			} catch (failure) {
				// The box takes its words back.
				setSends((old) => old.filter((other) => other.id !== entry.id))
				throw failure
			}
			setSends((old) =>
				old.map((other) => (other.id === entry.id ? { ...other, state: 'queued' } : other)),
			)
			setRefreshKey((key) => key + 1)
		},
		[send, pages],
	)

	return (
		<SubagentPaneView
			title={title}
			pages={pages}
			error={error}
			sends={sends}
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
			draftKey={draftKey}
			ofThread={ofThread}
		/>
	)
}

/** What is drawn of one page of the transcript. */
interface PageReading {
	page: AgentTranscriptPage
	offset: number
	working: boolean
}

/** The page's reading: two pages with the same messages and work are drawn once. */
function samePageReading(a: PageReading, b: PageReading) {
	return (
		a.offset === b.offset &&
		a.working === b.working &&
		a.page.messages === b.page.messages &&
		a.page.work === b.page.work &&
		a.page.task === b.page.task &&
		a.page.threadTask === b.page.threadTask &&
		workingSince(a.page) === workingSince(b.page)
	)
}

/** A message on its way to an agent has nothing to press. */
const NOTHING_TO_PRESS: PendingActions = {
	onSendNow: () => {},
	onSave: async () => {},
	onRemove: () => {},
	canSendNow: false,
}

/** The messages without a row, as the waiting rows drawn on the panel's message box. */
function pendingRows(
	queued: readonly string[],
	sends: readonly PaneSend[],
): PendingMessages | undefined {
	const waiting = [
		...queued.map((text, at) => ({ id: `held:${at}`, text, state: 'queued' as const })),
		...sends.map((send) => ({ id: `pane:${send.id}`, text: send.text, state: send.state })),
	]
	if (waiting.length === 0) return undefined
	return {
		rows: waiting.map(({ id, text, state }) => ({
			id,
			text,
			editable: false,
			...(state === 'queued'
				? { kind: 'queued' as const, note: 'Queued', shows: true as const }
				: { kind: 'sending' as const, note: 'Sending' }),
		})),
	}
}

/** A saved page holds no more of a message than this, so Copy could give only its start. */
const PAGE_MESSAGE_CUT = 4_000

/** The person's own message here offers Copy, as it does in the conversation. */
const copyOwn = (message: ChatMessage) =>
	message.text.length < PAGE_MESSAGE_CUT ? <PromptCopy text={message.text} /> : null

const PageTranscript = memo(function PageTranscript({ page, offset, working }: PageReading) {
	const saved = restoreHistoryWork(emptyThread(), withoutTaskText(page, offset), page.work)
	return (
		<Transcript
			thread={working ? asWorking(saved, workingSince(page)) : saved}
			dateSeparators={false}
			// The panel reads a saved page, not the agent's request: it cannot say a reply is slow.
			requestObserved={false}
			// The keyboard's way between messages is the conversation's own, not a side panel's.
			messageNavigation={false}
			renderPromptAction={copyOwn}
		/>
	)
}, samePageReading)

/**
 * The task is drawn at the top, so the transcript's own copy of it is emptied (an empty message
 * is not drawn) while it stays in the list, because the agent's steps hang on it.
 */
function withoutTaskText(page: AgentTranscriptPage, offset: number) {
	// A line about how the thread began may stand before it.
	const first = page.messages.find((message) => message.role === 'user')
	return offset === 0 && page.task && first && page.task.startsWith(first.text.slice(0, 200))
		? page.messages.map((message) => (message === first ? { ...message, text: '' } : message))
		: page.messages
}

/**
 * The task at the top. A thread's is what the project chat wrote for it, not words of the person's:
 * one closed line that opens to it. A thread started before the task was marked has only its whole
 * first message, Namzu's framing included, and the line says so. Any other agent's task is a bubble.
 */
function TaskBubble({
	task,
	threadTask,
	ofThread,
}: {
	task: string
	threadTask?: string | undefined
	ofThread: boolean
}) {
	if (!ofThread)
		return (
			<Message from="user" className="subagent-pane-task">
				<MessageContent text={task} />
			</Message>
		)
	return (
		<Collapsible className="subagent-pane-brief" data-thread-task>
			<CollapsibleTrigger className="subagent-pane-brief-trigger">
				<span>
					{threadTask === undefined
						? 'Full instructions from the project chat'
						: 'Instructions from the project chat'}
				</span>
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
			</CollapsibleTrigger>
			<CollapsiblePanel>
				<div className="subagent-pane-brief-text">
					<MessageContent text={threadTask ?? task} markdown settled literalHtml />
				</div>
			</CollapsiblePanel>
		</Collapsible>
	)
}

/** What the panel draws from what was read; no reading and no timers, so it can be drawn on its own. */
export function SubagentPaneView({
	title,
	pages,
	error,
	queued = [],
	sends = [],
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
	draftKey,
	ofThread = false,
}: {
	title: string
	pages: ReadonlyMap<number, AgentTranscriptPage>
	error: boolean
	/** Words known to wait, drawn as they are. */
	queued?: readonly string[]
	/** The messages the person wrote here; those the pages have a row for are not drawn twice. */
	sends?: readonly PaneSend[]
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
	/** Names the thread shown, for what is unsent in its box. */
	draftKey?: string
	ofThread?: boolean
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
	const held = [...pages].sort(([a], [b]) => a - b)
	// Matched while drawing, so the row and its stand-in are never on screen together.
	const unresolved = unresolvedSends(
		sends,
		held.flatMap(([, page]) => page.messages),
		first,
	)
	const pending = pendingRows(queued, unresolved)
	const lastOffset = held.at(-1)?.[0]
	// Enter brings the end into view, where the message stands.
	const body = useRef<HTMLDivElement>(null)
	const written = sends.at(-1)?.id ?? 0
	const followed = useRef(0)
	// Whether the person is still at the end Enter took them to.
	const atEnd = useRef(false)
	useLayoutEffect(() => {
		// A refused message leaving the list moves nothing.
		if (written <= followed.current) return
		followed.current = written
		const node = body.current
		if (node) node.scrollTop = node.scrollHeight
		atEnd.current = true
	}, [written])
	// Its row and the reply are written at the transcript's end: while it has none, the pages are
	// followed there.
	const next = unresolved.length > 0 ? last?.nextCursor : undefined
	const sought = useRef<number | undefined>(undefined)
	useEffect(() => {
		if (next === undefined || next === cursor) return
		sought.current = next
		setCursor(next)
	}, [next, cursor, setCursor])
	// A page the person opened is read from where they are; one sought for their message is followed.
	const drawnOffset = useRef(lastOffset)
	useLayoutEffect(() => {
		if (drawnOffset.current !== undefined && lastOffset !== drawnOffset.current)
			atEnd.current &&= lastOffset === sought.current
		drawnOffset.current = lastOffset
	}, [lastOffset])
	// Whatever grows or shrinks, a reader at the end stays there; it is set before the frame is painted.
	const content = useRef<HTMLDivElement>(null)
	useEffect(() => {
		const node = body.current
		if (!node || !content.current || typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(() => {
			if (atEnd.current) node.scrollTop = node.scrollHeight
		})
		observer.observe(node)
		observer.observe(content.current)
		return () => observer.disconnect()
	}, [])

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
			<div
				className="subagent-pane-body"
				ref={body}
				onScroll={(event) => {
					const node = event.currentTarget
					atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24
				}}
			>
				<div ref={content}>
					{error && <p role="alert">Could not read this subagent’s work.</p>}
					{pages.size === 0 && !error && <p>Loading…</p>}
					{first?.task && (
						<TaskBubble
							task={first.task}
							threadTask={first.threadTask}
							ofThread={ofThread || thread !== undefined || first.threadTask !== undefined}
						/>
					)}
					{first?.threadWords && (
						<Message from="user" className="message user">
							<MessageContent text={first.threadWords} />
							<MessageFooter direction="sent" focusable>
								{first.threadWords.length < PAGE_MESSAGE_CUT && (
									<PromptCopy text={first.threadWords} />
								)}
							</MessageFooter>
						</Message>
					)}
					{first?.model && (
						<p className="subagent-pane-model">
							<span>Model</span> {first.model}
						</p>
					)}
					{first?.copies && <ThreadCopies copies={first.copies} running={running} />}
					<SentHeadingContext.Provider
						value={thread ? 'Message to the thread' : 'Message to the agent'}
					>
						{held.map(([offset, page]) => (
							<PageTranscript
								key={offset}
								page={page}
								offset={offset}
								working={running && offset === lastOffset}
							/>
						))}
					</SentHeadingContext.Provider>
					{last?.nextCursor !== undefined && last.nextCursor !== cursor && (
						<button type="button" onClick={() => setCursor(last.nextCursor ?? cursor)}>
							More messages
						</button>
					)}
					{shownStats && (
						<p className="subagent-pane-footer">
							{stopped && <strong>{stopped} · </strong>}
							{footerText(shownStats)}
						</p>
					)}
				</div>
			</div>
			{pending && (
				<PendingTail
					pending={pending}
					actions={NOTHING_TO_PRESS}
					editing={null}
					onEditingChange={() => {}}
				/>
			)}
			{thread ? (
				thread.open && canSend ? (
					<CompactComposer
						keep={draftKey}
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
						keep={draftKey}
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
