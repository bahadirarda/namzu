import {
	Fragment,
	type ReactNode,
	createContext,
	memo,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
} from 'react'
import { flushSync } from 'react-dom'
import { unfinishedReply } from '../shared/history-work.js'
import {
	type ThreadState,
	type TimelineEntry,
	isDivider,
	threadPhase,
} from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { replyTextOf } from '../shared/reply.js'
import type { ScheduleResultAnswer } from '../shared/schedule-protocol.js'
import { serviceAskText } from '../shared/service-asks.js'
import type { TranscriptDetail } from '../shared/settings-protocol.js'
import { readShellRecord } from '../shared/shell-record.js'
import { THREAD_NEWS_HINT, type ThreadNews, threadNewsLine } from '../shared/thread-news.js'
import {
	type ActivityActions,
	ActivityActionsContext,
	BackgroundJobsContext,
	type DelegationActions,
	DisclosureContext,
	ThreadCardsContext,
	ThreadSuggestionsContext,
} from './activity-actions.js'
import { AttachmentList } from './attachment-list.js'
import { AttachmentSessionContext } from './attachment-picture.js'
import { shownReplyText } from './citation-model.js'
import { ReplySources } from './citation-pill.js'
import { COMPACTING_TEXT, COMPACTION_FAILED_TEXT, compactedText } from './context-ring.js'
import { isDecisionTool } from './decision-model.js'
import { WholeMessage } from './earlier-messages.js'
import { EditingMessageContext } from './editing-message.js'
import { ProjectFilesContext, useTurnFiles } from './file-panel/project-files.js'
import { type FinishedWork, finishedWorkBefore } from './finished-work-model.js'
import { FinishedWorkRow } from './finished-work-row.js'
import { FoldChevron } from './fold-chevron.js'
import { describeFailure, withoutSavedClaim } from './friendly-errors.js'
import { ChevronRightIcon } from './icons.js'
import { useMessageRows } from './message-rows.js'
import { Message, MessageContent, MessageFooter, timeDescription, timeRoleOf } from './message.js'
import { OutOfSightContext } from './out-of-sight.js'
import { TurnOutputs, useTurnOutputCards } from './output-card.js'
import { PalMessageReceipts, palMessageSends } from './pal-message-receipts.js'
import { PersonText } from './person-text.js'
import { PlanBox, PlanRow, PlanTouched } from './plan-row-view.js'
import { isTaskEntry, isToolLoadEntry, latestPlanTurn, planChanges } from './plan-row.js'
import { PrNews, isPrNews } from './pr-news.js'
import { ProviderNameContext } from './provider-name-context.js'
import { RenderBoundary } from './render-boundary.js'
import { renderedEqual } from './rendered-equal.js'
import { RepeatRow, repeatGroups } from './repeat-run.js'
import { ReplyAnnouncement } from './reply-announcement.js'
import { promptRowRests, stoppedPrompt } from './reply-end.js'
import { findingsOfTool } from './review-findings-model.js'
import { RewindLine } from './rewind-line.js'
import { useSavedToolOutput } from './saved-tool-output.js'
import { scheduleCreatedOfTool } from './schedule-review-card-model.js'
import { ScheduledResultRow } from './scheduled-results.js'
import { ShellCell } from './shell-cell-view.js'
import { shellRecordCell } from './shell-record-cell.js'
import { savedSkillOfTool } from './skill-save-card-model.js'
import { StepPictures } from './step-pictures.js'
import { ThreadCards, startedThreads } from './thread-cards.js'
import { ThreadSuggestions, suggestionState, suggestionsIn } from './thread-suggestions.js'
import { ReplyArrivalContext } from './throttled-text.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'
import { ToolTranscriptRow, actionIcon, countedLines } from './tool-transcript-row.js'
import { useTranscriptDetail } from './transcript-detail.js'
import {
	type TranscriptTurn,
	actionRunKind,
	actionRunLabel,
	cutOffNote,
	dateSeparatorFlags,
	dateSeparatorLabel,
	elapsedLabel,
	leftNote,
	replyClock,
	runActionOf,
	runDefaultOpen,
	splitActivity,
	stoppedWorkSummary,
	thoughtLabel,
	toolGroupLabel,
	transcriptTurns,
	turnNotice,
	workBlockOpen,
} from './transcript-layout.js'
import { turnInputsUnchanged } from './transcript-memo.js'
import {
	SHOWN_ELAPSED_MS,
	STOP_HOOKS_SHOWN_MS,
	correctedAfter,
	foldParts,
	liveIndicator,
	liveStep,
	narrationBeingWritten,
	runParts,
	sendingSince,
	subagentAtWork,
	transcriptEntryKey,
	turnActiveMs,
	turnActivityLabel,
	turnCompleted,
	useLineWords,
	useSlowReply,
	useTranscriptEntryMotion,
	useTranscriptPhaseMotion,
	writingMessage,
	writtenLabel,
} from './transcript-motion.js'
import { firstPiece, holdsTurnsBack, nextPiece, turnsHeldBack } from './transcript-tail.js'
import { attentionFlags, turnAttention } from './turn-attention.js'
import { turnChanges } from './turn-changes.js'
import { type ModelFacts, turnChoiceLines } from './turn-choice-lines.js'
import { SentHeadingContext, TurnHeading, TurnHeadingContext, sentWho } from './turn-heading.js'
import { refusalNote, savingNote } from './turn-note-text.js'
import { AttentionFlags, TurnOutcomeLine, visibleOutcome } from './turn-outcome-line.js'
import { TurnRecovery } from './turn-recovery.js'
import { Button } from './ui/button.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import { markedIndex } from './unread-line.js'
import { withWaitingCalls } from './waiting-calls.js'
import { WorkMark } from './work-mark.js'
import { WorkflowEndLine } from './workflow-run-card.js'
import { type WorkDisclosureChoices, workDisclosureKey } from './workspace-presentation.js'
import './transcript-motion.css'
import './transcript-rhythm.css'

/** A reply is settled once it stops streaming; only then are its file references looked up. */
function replySettled(
	thread: ThreadState,
	entry: Extract<TimelineEntry, { kind: 'message' }>,
	message: ChatMessage | undefined,
): boolean {
	return (
		message?.status !== 'pending' &&
		(turnOver(thread, entry) ||
			// A correction delivered since has parted it from what is still being written, so its
			// action row is there before the turn ends and nothing above the correction grows then.
			correctedAfter(thread, entry))
	)
}

/** Which reply of its conversation a message is, so that what was run from it stays under its box. */
function replyKey(message: ChatMessage, entry: TimelineEntry): string {
	return `${message.messageId ?? transcriptEntryKey(entry)}/${message.textPartId ?? ''}`
}

/** Whether the turn of this message can no longer add to it, whether or not it was finished. */
function turnOver(
	thread: ThreadState,
	entry: Extract<TimelineEntry, { kind: 'message' }>,
): boolean {
	return !thread.running || entry.turn !== thread.turn || !!thread.turns[entry.turn]?.stopReason
}

function Entry({
	entry,
	thread,
	action,
	quiet = false,
	showTime = true,
	footerBelow = false,
	streaming = false,
	writing,
	part = false,
	headless = false,
}: {
	/** The reply is being written in this entry; `done` once the model has finished the message. */
	writing?: { done: boolean }
	/** A thought alone in its fold: the fold's line stands for its head. */
	headless?: boolean
	/**
	 * The reply's text as one piece of the reply's column: no container, no footer of its own. The
	 * column carries the one footer after its last piece.
	 */
	part?: boolean
	entry: TimelineEntry
	thread: ThreadState
	/** The reply's action row; shown once the reply has settled. */
	action?: ReactNode
	/** Narration still being written; the row carries it as `data-streaming`. */
	streaming?: boolean
	/** Inside a Worked block: no visible clock; the time stays in the row's tooltip. */
	quiet?: boolean
	/** A reply shows one clock, under its last answer; the other answer messages leave it out. */
	showTime?: boolean
	/** The reply's action row is drawn after the cards the reply made, not here. */
	footerBelow?: boolean
}) {
	const editing = useContext(EditingMessageContext)
	if (entry.kind === 'rewind') {
		const at = thread.timeline.indexOf(entry)
		return (
			<RewindLine
				entry={entry}
				entryKey={transcriptEntryKey(entry)}
				timed={[thread.timeline[at - 1], thread.timeline[at + 1]].some(
					(other) => other?.kind === 'rewind',
				)}
			/>
		)
	}
	if (entry.kind === 'shortened')
		return (
			<p
				className="transcript-shortened"
				data-compaction={entry.failed ? 'failed' : 'done'}
				data-transcript-entry-key={transcriptEntryKey(entry)}
			>
				{entry.failed ? COMPACTION_FAILED_TEXT : compactedText(entry)}
			</p>
		)
	if (entry.kind === 'tool') {
		const tool = thread.tools[entry.id]
		return tool ? (
			<div
				className="tool-list"
				data-timeline-turn={entry.turn}
				data-transcript-entry-key={transcriptEntryKey(entry)}
			>
				<ToolTranscriptRow thread={thread} id={entry.id} quiet={quiet} />
			</div>
		) : null
	}
	if (entry.kind === 'reasoning') {
		const thought = thread.reasoning[entry.id]
		// A thought read back after a restart kept no text, and says so.
		if (thought?.kept && !thought.text.trim())
			return (
				<section
					className="reasoning"
					aria-label="Thinking"
					data-timeline-turn={entry.turn}
					data-reasoning-id={entry.id}
					data-transcript-entry-key={transcriptEntryKey(entry)}
				>
					{!headless && <p className="reasoning-head">{thoughtLabel(thought) ?? 'Thought'}</p>}
					<p>Its text was not saved.</p>
				</section>
			)
		// A redacted block can drive Thinking, but cannot invent a public body.
		return thought?.text.trim() ? (
			<section
				className="reasoning"
				aria-label="Thinking"
				data-timeline-turn={entry.turn}
				data-reasoning-id={entry.id}
				data-transcript-entry-key={transcriptEntryKey(entry)}
				title={timeDescription(thought.startedTime ?? thought.endedTime)}
			>
				{!headless && thoughtLabel(thought) && (
					<p className="reasoning-head">{thoughtLabel(thought)}</p>
				)}
				<MessageContent text={thought.text} markdown done={thought.endedTime !== undefined} />
			</section>
		) : null
	}
	const message = thread.messages[entry.index]
	const settled = replySettled(thread, entry, message)
	if (part && message?.role === 'assistant' && (message.text.trim() || message.attachments?.length))
		return (
			<div
				className="message-part"
				role={message.phase === 'commentary' ? 'group' : undefined}
				aria-label={message.phase === 'commentary' ? 'Progress update' : undefined}
				title={
					quiet || !showTime ? timeDescription(message.time, timeRoleOf(message.role)) : undefined
				}
				data-timeline-turn={entry.turn}
				data-message-id={message.messageId}
				data-text-part={message.textPartId}
				data-message-phase={message.phase}
				data-streaming={streaming ? '' : undefined}
				data-transcript-entry-key={transcriptEntryKey(entry)}
			>
				<MessageContent
					className="message-body"
					text={settled ? shownReplyText(message.text, message.citations) : message.text}
					citations={settled ? message.citations : undefined}
					markdown
					settled={settled}
					writing={writing !== undefined}
					done={writing?.done}
					finished={message.status === 'completed' || turnOver(thread, entry)}
					diagrams
					commands={replyKey(message, entry)}
				/>
				{message.attachments && (
					<div className="mt-2">
						<AttachmentList attachments={message.attachments} />
					</div>
				)}
				{message.clipped && message.messageId && <WholeMessage messageId={message.messageId} />}
				{settled && <ReplySources citations={message.citations} />}
				{message.cutOff && <p className="notice">{cutOffNote(thread, entry)}</p>}
			</div>
		)
	// The person's last message, being changed where it stands: an editor, and no row under it.
	const edited =
		editing !== null && message?.role === 'user' && message.messageId === editing.messageId
	// What the pull request watch wrote is one line of news, with nothing the person can do to it.
	if (message && isPrNews(message))
		return (
			<PrNews
				message={message}
				data-timeline-turn={entry.turn}
				data-message-id={message.messageId}
				data-transcript-entry-key={transcriptEntryKey(entry)}
			>
				{/* A saved one that is long comes back cut, as any message does. */}
				{message.clipped && message.messageId && <WholeMessage messageId={message.messageId} />}
			</PrNews>
		)
	// The person's own "!" command, drawn as the command it was rather than as words they said.
	const command = message?.role === 'user' ? readShellRecord(message.text) : undefined
	return message?.text.trim() || message?.attachments?.length || edited ? (
		<Message
			from={message.role}
			className={`message ${message.role}${message.phase === 'commentary' ? ' commentary' : ''}${message.unsent ? ' unsent' : ''}${message.sending ? ' sending' : ''}`}
			role={message.phase === 'commentary' ? 'group' : undefined}
			aria-label={message.phase === 'commentary' ? 'Progress update' : undefined}
			title={
				quiet || !showTime ? timeDescription(message.time, timeRoleOf(message.role)) : undefined
			}
			data-timeline-turn={entry.turn}
			data-message-id={message.messageId}
			data-text-part={message.textPartId}
			data-message-phase={message.phase}
			data-streaming={streaming ? '' : undefined}
			data-transcript-entry-key={transcriptEntryKey(entry)}
		>
			{message.role === 'user' && (edited ? editing?.files : message.attachments)?.length ? (
				<AttachmentList
					attachments={(edited ? editing?.files : message.attachments) ?? []}
					layout="cards"
					delivering={message.status === 'pending' || message.sending === true}
				/>
			) : null}
			{/* A message of attachments alone has no bubble, unless it has to say it did not go. */}
			{edited ? (
				<MessageContent className="message-bubble editing">{editing?.editor}</MessageContent>
			) : command ? (
				<MessageContent className="message-command">
					<ShellCell structured cell={shellRecordCell(command)} />
					{message.unsent && (
						<div className="unsent-row">
							<span className="unsent-mark">Not sent</span>
							{action}
						</div>
					)}
				</MessageContent>
			) : message.role === 'user' ? (
				(message.text.trim() || message.unsent) && (
					<MessageContent className="message-bubble">
						{message.text.trim() && (
							<PersonText text={message.text} messageId={message.messageId} />
						)}
						{message.unsent && (
							<div className="unsent-row">
								<span className="unsent-mark">Not sent</span>
								{action}
							</div>
						)}
					</MessageContent>
				)
			) : (
				<MessageContent
					className="message-body"
					text={settled ? shownReplyText(message.text, message.citations) : message.text}
					citations={settled ? message.citations : undefined}
					markdown
					settled={settled}
					finished={message.status === 'completed' || turnOver(thread, entry)}
					diagrams
					commands={replyKey(message, entry)}
				/>
			)}
			{message.role !== 'user' && message.attachments && (
				<div className="mt-2">
					<AttachmentList attachments={message.attachments} />
				</div>
			)}
			{message.clipped && message.messageId && !edited && (
				<WholeMessage messageId={message.messageId} />
			)}
			{message.role === 'assistant' && settled && <ReplySources citations={message.citations} />}
			{message.cutOff && <p className="notice">{cutOffNote(thread, entry)}</p>}
			{!footerBelow && !message.unsent && !edited && (
				<MessageFooter
					time={quiet || !showTime ? undefined : message.time}
					direction={timeRoleOf(message.role)}
					focusable
					atRest={message.role === 'user' && promptRowRests(thread, entry, message)}
				>
					{(message.role === 'user' || (message.text.trim() && settled)) &&
						!message.sending &&
						// A command is not copied, edited or forked as a message: its box copies itself.
						!command &&
						action}
				</MessageFooter>
			)}
		</Message>
	) : null
}

const entryKey = transcriptEntryKey

/** The line before the first reply the reader has not seen. */
function UnreadSeparator() {
	return (
		// biome-ignore lint/a11y/useFocusableInteractive: nothing is moved by this line.
		<div
			className="transcript-unread"
			data-unread-line=""
			// The app's own words: Find in the conversation does not match them.
			data-find-skip=""
			// biome-ignore lint/a11y/useSemanticElements: an hr cannot hold the words on the line.
			role="separator"
			aria-label="New messages"
		>
			New messages
		</div>
	)
}

/** Which message the unread line stands before, and the last one the reader had seen. */
export interface UnreadAt {
	id: string
	part?: string
	after: string
}

function unreadIndexes(thread: ThreadState, unread: UnreadAt | undefined) {
	if (!unread) return undefined
	const at = thread.messages.findIndex(
		(message) =>
			message.messageId === unread.id && (!unread.part || message.textPartId === unread.part),
	)
	if (at < 0) return undefined
	return { at, seen: markedIndex(thread.messages, unread.after) }
}

function DateSeparator({ at }: { at: number }) {
	return (
		<p className="transcript-date-separator">
			<time dateTime={new Date(at).toISOString()}>{dateSeparatorLabel(at)}</time>
		</p>
	)
}

/** Times of the visible messages that start a new stretch of the conversation, by entry key. */
function separatorTimes(
	groups: ReturnType<typeof transcriptTurns>,
	thread: ThreadState,
): Map<string, number> {
	const visible: { key: string; at: number | undefined }[] = []
	for (const group of groups)
		for (const segment of group.segments)
			for (const entry of [...segment.user, ...segment.answer])
				visible.push({
					key: entryKey(entry),
					at: entry.kind === 'message' ? thread.messages[entry.index]?.time?.at : undefined,
				})
	const flags = dateSeparatorFlags(visible.map((item) => item.at))
	const result = new Map<string, number>()
	visible.forEach((item, index) => {
		if (flags[index] && item.at !== undefined) result.set(item.key, item.at)
	})
	return result
}

export { WorkMark }

function PhaseLabel({ label, animate, live }: { label: string; animate: boolean; live: boolean }) {
	const ref = useRef<HTMLSpanElement>(null)
	useTranscriptPhaseMotion(ref, label, animate, false, live)
	return (
		<span className="transcript-phase-label" ref={ref} aria-hidden="true">
			<span className="transcript-phase-text">{label}</span>
		</span>
	)
}

/**
 * Two or more consecutive actions between narration: one summary row that counts what was done,
 * with the rows under it. Open while the work is going, and when it is short.
 */
function ToolRun({
	entries,
	thread,
	last,
	turnLive,
	disclosureKey,
	workDisclosures,
	onWorkDisclosureChange,
	sole,
}: {
	entries: TimelineEntry[]
	thread: ThreadState
	/** Nothing but this run follows it in the work, so more actions may still join it. */
	last: boolean
	turnLive: boolean
	/** This run is the only group the fold holds, so the fold's line is its header. */
	sole?: boolean
	disclosureKey?: string
	workDisclosures?: WorkDisclosureChoices
	onWorkDisclosureChange?: (key: string, open: boolean) => void
}) {
	const [chosenOpen, setChosenOpen] = useState<boolean>()
	const detail = useTranscriptDetail()
	const presentations = entries.flatMap((entry) => {
		const presentation =
			entry.kind === 'tool' ? toolTranscriptPresentation(thread, entry.id) : undefined
		return presentation ? [presentation] : []
	})
	const active = presentations.some((item) => item.state === 'running' || item.state === 'waiting')
	const live = active || (turnLive && last)
	// The header speaks of running only while something under it still does, however long the run
	// stays open to more.
	const delegation = useContext(ActivityActionsContext)?.delegation
	const going =
		active ||
		(live &&
			entries.some(
				(entry) => entry.kind === 'tool' && subagentAtWork(thread, entry.id, delegation?.live),
			))
	const states = presentations.map((item) => item.state)
	const actions = presentations.map(runActionOf)
	const attention = turnAttention(thread, entries)
	const failures = attention.failedCommands + (attention.failedActions ?? 0)
	const lookups = presentations.length > 0 && presentations.every((item) => item.kind === 'lookup')
	const label = lookups
		? toolGroupLabel(
				entries.flatMap((entry) =>
					entry.kind === 'tool' && thread.tools[entry.id] ? [thread.tools[entry.id]] : [],
				),
				active,
				states,
			)
		: actionRunLabel(actions, going, false, failures)
	// The short line hides some kinds; the tooltip lists them all.
	const fullLabel = lookups ? label : actionRunLabel(actions, going, true, failures)
	const Icon = actionIcon(actionRunKind(actions))
	// A run the person watched work stays open when it ends, however long it grew.
	const watched = useRef(false)
	if (live) watched.current = true
	// A failure stays closed: the group's own line and the row say it. A refusal opens to its reason.
	const defaultOpen =
		detail === 'everything' ||
		watched.current ||
		runDefaultOpen(live, presentations.length, attention.notAllowed > 0)
	const controlled = !!disclosureKey && !!onWorkDisclosureChange
	const saved = disclosureKey ? workDisclosures?.[disclosureKey] : undefined
	// Subagents and background commands are rows of the group they sit in: one more summary row
	// above them would say the same thing the header does.
	const groupRows =
		presentations.length > 0 &&
		presentations.every((item) => item.kind === 'delegate' || item.shell?.background === true)
	// Without a header of its own the run is only its rows. The same elements stand either way, so
	// a row the person opened stays open, with its focus, when the header goes as the reply ends.
	const bare = groupRows || (sole && !live && (controlled ? saved : chosenOpen) === undefined)
	const runOpen = bare || (controlled ? (saved ?? defaultOpen) : (chosenOpen ?? defaultOpen))
	return (
		<Collapsible
			className={
				bare
					? 'contents'
					: `tool tool-group${active ? ' active' : ''}${states.includes('waiting') ? ' waiting' : ''}`
			}
			open={runOpen}
			onOpenChange={(open) => {
				if (disclosureKey && onWorkDisclosureChange) onWorkDisclosureChange(disclosureKey, open)
				else setChosenOpen(open)
			}}
		>
			{bare ? null : (
				<CollapsibleTrigger className="tool-trigger tool-run-trigger">
					<Icon className="tool-icon" aria-hidden="true" />
					<span className="tool-label" title={fullLabel}>
						{label}
					</span>
					{states.includes('waiting') && <span className="tool-status">Waiting</span>}
					<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
				</CollapsibleTrigger>
			)}
			{!runOpen && <StepPictures thread={thread} entries={entries} />}
			<CollapsiblePanel keepMounted instant={bare} className={bare ? 'contents' : undefined}>
				<div
					className="tool-group-entries"
					data-sole={bare || undefined}
					// Steps of one kind of work are one card; a list of subagents or background commands is not.
					data-card={(!groupRows && entries.length > 1) || undefined}
				>
					{repeatGroups(thread, entries).map((group) => {
						const rows = group.map((entry) => (
							<Entry key={entryKey(entry)} entry={entry} thread={thread} quiet />
						))
						const first = group[0]
						return group.length > 1 && first ? (
							<RepeatRow key={`repeat:${entryKey(first)}`} thread={thread} entries={group}>
								{rows}
							</RepeatRow>
						) : (
							rows
						)
					})}
				</div>
			</CollapsiblePanel>
		</Collapsible>
	)
}

/** The entries a fold draws: not the plan's own bookkeeping, not a tool being loaded. */
function rowEntries(thread: ThreadState, entries: TimelineEntry[]): TimelineEntry[] {
	return entries.filter(
		(entry) =>
			entry.kind !== 'tool' ||
			(Boolean(thread.tools[entry.id]) &&
				!isTaskEntry(thread, entry) &&
				!isToolLoadEntry(thread, entry)),
	)
}

/** Whether all a fold's actions stand together, so a header over them would repeat the fold's line. */
function hasOneGroup(thread: ThreadState, entries: TimelineEntry[]): boolean {
	return splitActivity(rowEntries(thread, entries)).filter((part) => 'run' in part).length === 1
}

function ActivityEntries({
	entries,
	thread,
	turn,
	turnLive,
	workDisclosures,
	onWorkDisclosureChange,
	sole,
	headless,
}: {
	entries: TimelineEntry[]
	thread: ThreadState
	turn: number
	turnLive: boolean
	/** The fold holds one thought and nothing else. */
	headless?: boolean
	/** The fold holds one group of actions (`hasOneGroup`). */
	sole: boolean
	workDisclosures?: WorkDisclosureChoices
	onWorkDisclosureChange?: (key: string, open: boolean) => void
}) {
	const parts = splitActivity(rowEntries(thread, entries))
	const repeatOf = (group: TimelineEntry[]) => {
		const first = group[0]
		const key = first && workDisclosureKey(turn, `repeat:${entryKey(first)}`)
		return {
			open: key ? workDisclosures?.[key] : undefined,
			onOpenChange:
				key && onWorkDisclosureChange
					? (open: boolean) => onWorkDisclosureChange(key, open)
					: undefined,
		}
	}
	return parts.map((part, index) => {
		if ('entry' in part)
			return (
				<Entry
					key={entryKey(part.entry)}
					entry={part.entry}
					thread={thread}
					headless={headless}
					quiet
				/>
			)
		const actions = part.run.filter((entry) => entry.kind === 'tool')
		const first = actions[0]
		if (!first) return null
		// One action is just its row; the summary starts at two.
		if (actions.length === 1)
			return part.run.map((entry) => (
				<Entry key={entryKey(entry)} entry={entry} thread={thread} quiet />
			))
		// Nothing but the same call again and again is one row, not a group of rows. A thought before
		// them stays its own row.
		const groups = repeatGroups(thread, part.run)
		const ran = workDisclosureKey(turn, `run:${entryKey(first)}`)
		const [calls, ...others] = groups.filter((group) => group[0]?.kind === 'tool')
		if (calls && !others.length && calls.length === actions.length)
			return groups.map((group) =>
				group === calls ? (
					<RepeatRow
						key={entryKey(first)}
						thread={thread}
						entries={group}
						{...repeatOf(group)}
						open={repeatOf(group).open ?? (ran ? workDisclosures?.[ran] : undefined)}
					>
						{group.map((entry) => (
							<Entry key={entryKey(entry)} entry={entry} thread={thread} quiet />
						))}
					</RepeatRow>
				) : (
					group.map((entry) => <Entry key={entryKey(entry)} entry={entry} thread={thread} quiet />)
				),
			)
		return (
			<ToolRun
				key={entryKey(first)}
				entries={part.run}
				thread={thread}
				last={index === parts.length - 1}
				turnLive={turnLive}
				sole={sole}
				disclosureKey={workDisclosureKey(turn, `run:${entryKey(first)}`)}
				workDisclosures={workDisclosures}
				onWorkDisclosureChange={onWorkDisclosureChange}
			/>
		)
	})
}

/** Nothing new for a long while; the header and the row under the conversation say it alike. */
const SlowReplyContext = createContext(false)

/** A stop is under way. A context, so a memoised turn redraws its line when it changes. */
const StoppingContext = createContext(false)

function hasPublicActivity(entries: TimelineEntry[], thread: ThreadState): boolean {
	return entries.some((entry) => {
		if (isDivider(entry)) return false
		if (entry.kind === 'tool')
			return Boolean(thread.tools[entry.id]) && !isToolLoadEntry(thread, entry)
		if (entry.kind === 'reasoning')
			return Boolean(thread.reasoning[entry.id]?.text.trim() || thread.reasoning[entry.id]?.kept)
		const message = thread.messages[entry.index]
		return Boolean(message?.text.trim() || message?.attachments?.length)
	})
}

/**
 * Words of the model, a question or a plan put to the person, or a shortening: the run before it
 * takes no more steps.
 */
function endsRun(thread: ThreadState, entry: TimelineEntry): boolean {
	if (entry.kind === 'tool') {
		const tool = thread.tools[entry.id]
		return Boolean(tool && isDecisionTool(tool))
	}
	return entry.kind === 'message' || isDivider(entry)
}

/**
 * Whether a run of work has rows of its own: loading a tool and keeping the plan are not, and a
 * thought a relaunch restored without its text shows nothing.
 */
function hasRunRows(entries: TimelineEntry[], thread: ThreadState): boolean {
	return entries.some((entry) => {
		if (entry.kind === 'tool')
			return (
				Boolean(thread.tools[entry.id]) &&
				!isToolLoadEntry(thread, entry) &&
				!isTaskEntry(thread, entry)
			)
		// Thoughts are only here where they are shown, and notes only where they are folded.
		if (entry.kind === 'reasoning') return hasThoughtRow(thread, entry.id)
		return entry.kind === 'message'
	})
}

const hasThoughtRow = (thread: ThreadState, id: string): boolean =>
	Boolean(thread.reasoning[id]?.text.trim() || thread.reasoning[id]?.kept)

/** The rows a fold shows: a thought that kept no words shows none. */
function drawnEntries(thread: ThreadState, entries: TimelineEntry[]): TimelineEntry[] {
	return rowEntries(thread, entries).filter(
		(entry) => entry.kind !== 'reasoning' || hasThoughtRow(thread, entry.id),
	)
}

/**
 * An action whose own row can stand as the line of its work: not a question or a plan, not a card,
 * not a subagent or a command left running.
 */
function isOrdinaryAction(thread: ThreadState, id: string): boolean {
	const tool = thread.tools[id]
	if (
		!tool ||
		isDecisionTool(tool) ||
		savedSkillOfTool(tool) ||
		scheduleCreatedOfTool(tool) ||
		findingsOfTool(tool)
	)
		return false
	const presentation = toolTranscriptPresentation(thread, id)
	return Boolean(
		presentation &&
			!presentation.decision &&
			presentation.kind !== 'delegate' &&
			presentation.kind !== 'delegation' &&
			presentation.kind !== 'workflow' &&
			presentation.shell?.background !== true,
	)
}

/** One run of the model's steps: one line, closed once it is done, with its rows behind it. */
function TurnActivity({
	thread,
	turn,
	entries,
	ownsTurnSummary,
	sole,
	folded,
	drawsPlan,
	disclosureKey,
	workDisclosures,
	onWorkDisclosureChange,
	answered,
	animate,
	now,
	planTurn,
}: {
	thread: ThreadState
	turn: number
	entries: TimelineEntry[]
	/** The latest turn that touched the plan; only it draws the plan itself. */
	planTurn?: number
	/** The model has written since, so this run is done even though the turn is still running. */
	answered: boolean
	/** The turn's newest run: it holds the live line, and afterwards what the turn came to. */
	ownsTurnSummary: boolean
	/** The turn's only run, so its line can speak for the whole turn. */
	sole: boolean
	/** It has a line of its own; otherwise only the plan is drawn here. */
	folded: boolean
	/** The plan of this turn is drawn here. */
	drawsPlan: boolean
	disclosureKey?: string
	workDisclosures?: WorkDisclosureChoices
	onWorkDisclosureChange?: (key: string, open: boolean) => void
	animate: boolean
	now: number
}) {
	const live = thread.running && thread.stopReason === undefined && thread.turn === turn
	// The task tools' rows fold into one plan row, drawn where the first of them was.
	const planAt = drawsPlan ? entries.findIndex((entry) => isTaskEntry(thread, entry)) : -1
	const planKey = workDisclosureKey(turn, 'plan')
	const changes = planAt >= 0 ? planChanges(thread, turn) : undefined
	// Only the newest run is the live line, and only until the model writes again.
	const liveLine = live && ownsTurnSummary && !answered
	// The plan stands in the flow, outside the fold, so a plan with steps left is not folded away.
	const planOutside = planAt >= 0 && planTurn === turn && thread.tasks.length > 0
	const slow = useContext(SlowReplyContext)
	const stopping = useContext(StoppingContext)
	const disclosures = useContext(DisclosureContext)
	const detail = useTranscriptDetail()
	const terse = detail === 'answers'
	// Closed until the person opens it; a choice they made always wins.
	const [chosenOpen, setChosenOpen] = useState<boolean>()
	const controlled = !!disclosureKey && !!onWorkDisclosureChange
	const savedOpen = disclosureKey ? workDisclosures?.[disclosureKey] : undefined
	// While the turn is live the header is its one line: the step it is on in the kernel's words,
	// else a named cause, else its name; an open thought is said after the time.
	// With the work folded away the line says that it goes on, not which step it is at.
	const step = liveLine && !terse ? liveStep(thread, entries) : undefined
	// A finished turn with one run says what the whole turn was, then the time apart from it. A run
	// among several says what that run did, and the last one what the turn came to.
	const fold =
		ownsTurnSummary && sole && !live ? foldParts(thread, turn, entries, terse) : undefined
	const run =
		liveLine || fold ? undefined : runParts(thread, turn, entries, ownsTurnSummary && !live, terse)
	const took = fold?.took ?? run?.took
	const added = fold?.added ?? run?.added
	const removed = fold?.removed ?? run?.removed
	const counted = countedLines(added, removed)
	const sentence = fold ? fold.sentence : Boolean(run)
	// Bad news is said on the line, while the work runs and after it, so it never looks fine while a
	// command failed. It opens nothing by itself: a first red test run is part of the work.
	const flags = attentionFlags(turnAttention(thread, entries))
	// While the provider is waited for, the row under the conversation says so and carries the one
	// mark and the clock; this line keeps only what the work was.
	const retrying = liveLine && thread.providerWait !== undefined
	const indicator =
		liveLine && !retrying ? liveIndicator(thread, { step, slow, stopping, terse }) : undefined
	// Whether this line has shown the mark, until the room it held has closed.
	const marked = useRef(false)
	if (indicator) marked.current = true
	const [, redraw] = useReducer((count: number) => count + 1, 0)
	const unmark = () => {
		marked.current = false
		redraw()
	}
	const heldWords = useLineWords(indicator, `${turn}:${terse}`, retrying)
	const label = liveLine ? (heldWords ?? 'Working') : ((fold ?? run)?.text ?? '')
	// The turn's clock leaves out the time it spent waiting for the person.
	const activeMs = indicator?.clock ? turnActiveMs(thread, turn, now) : undefined
	// A clock on a line that has just begun is noise.
	const elapsed =
		activeMs === undefined || activeMs < SHOWN_ELAPSED_MS ? undefined : elapsedLabel(activeMs)
	const savedTime = ownsTurnSummary
		? (thread.turns[turn]?.startedTime ??
			(thread.turns[turn]?.startedAt === undefined
				? undefined
				: { at: thread.turns[turn].startedAt, source: 'host' as const }))
		: undefined
	const savedDuration =
		ownsTurnSummary &&
		!live &&
		thread.turns[turn]?.recordedDurationMs !== undefined &&
		thread.turns[turn]?.startedAt === undefined
	// A call that waits for permission is in view while it does, unless the person shut the line or it
	// holds too much to show unasked. What opened for it stays open.
	const openedToAsk = useRef(false)
	if (
		liveLine &&
		!terse &&
		threadPhase(thread) === 'waiting' &&
		entries.filter((entry) => entry.kind === 'tool').length <= 8 &&
		entries.some(
			(entry) =>
				entry.kind === 'tool' && toolTranscriptPresentation(thread, entry.id)?.state === 'waiting',
		)
	)
		openedToAsk.current = true
	const blockOpen = workBlockOpen(
		controlled ? savedOpen : chosenOpen,
		detail === 'everything' || (!terse && openedToAsk.current),
	)
	const setBlockOpen = (open: boolean) => {
		if (disclosureKey && onWorkDisclosureChange) onWorkDisclosureChange(disclosureKey, open)
		else setChosenOpen(open)
	}
	// A step opened inside a block that stands open by itself: the block stays open with it.
	const inside = disclosures && {
		choices: disclosures.choices,
		choose: (key: string, open: boolean) => {
			disclosures.choose(key, open)
			if (open && blockOpen && (controlled ? savedOpen : chosenOpen) === undefined)
				setBlockOpen(true)
		},
	}
	const shown = drawnEntries(thread, entries)
	// The plan drawn in the fold is a second thing in it.
	const only = shown.length === 1 && (planAt < 0 || planOutside) ? shown[0] : undefined
	const loneThought = only?.kind === 'reasoning'
	// One action and nothing else: its row says what the line would say and opens at once, so no line
	// is drawn over it. A reply that ended well only, and there a line that shows the time stays.
	const single =
		!terse && only?.kind === 'tool' && isOrdinaryAction(thread, only.id) ? only : undefined
	// A work line the person shut stays that shut line: no row is drawn in its place.
	const shut = (controlled ? savedOpen : chosenOpen) === false
	const loneAction =
		single && !shut && (live ? !liveLine : !fold?.duration && turnCompleted(thread, turn))
			? single
			: undefined
	// The same while it is the running work, as long as the line's words would be the action's own:
	// the row is the line then, with the mark and the turn's time.
	// Thoughts shown beside it stay their own rows.
	const beside = shown.filter((entry) => entry.kind !== 'reasoning')
	const acting = beside.length === 1 && (planAt < 0 || planOutside) ? beside[0] : undefined
	const liveAction =
		!terse &&
		!shut &&
		liveLine &&
		acting?.kind === 'tool' &&
		isOrdinaryAction(thread, acting.id) &&
		(retrying ||
			indicator?.step ||
			indicator?.gap ||
			(indicator?.mark === 'waiting' &&
				toolTranscriptPresentation(thread, acting.id)?.state === 'waiting'))
			? acting
			: undefined
	const rowAlone = loneAction ?? liveAction
	const [repeated, ...more] = only ? [] : repeatGroups(thread, shown)
	const loneRepeat =
		!terse &&
		!shut &&
		(planAt < 0 || planOutside) &&
		repeated &&
		!more.length &&
		repeated.length > 1 &&
		repeated.length === shown.length &&
		!live &&
		!fold?.duration &&
		turnCompleted(thread, turn)
			? repeated
			: undefined
	// The line and the row that replaces it are different elements, so focus inside is carried over.
	// It is read while the old one is still on screen.
	const box = useRef<HTMLDivElement>(null)
	const wasLone = useRef(Boolean(rowAlone ?? loneRepeat))
	const carryFocus = useRef(false)
	if (Boolean(rowAlone ?? loneRepeat) !== wasLone.current)
		carryFocus.current = Boolean(box.current?.contains(document.activeElement))
	wasLone.current = Boolean(rowAlone ?? loneRepeat)
	useLayoutEffect(() => {
		if (!carryFocus.current) return
		carryFocus.current = false
		box.current
			?.querySelector<HTMLElement>(wasLone.current ? '.tool-trigger' : '.activity-trigger')
			?.focus({ preventScroll: true })
	})
	const lineTime = savedDuration
		? 'How long this work took'
		: live
			? undefined
			: [timeDescription(savedTime), took ? `Took ${took}` : undefined]
					.filter(Boolean)
					.join('. ') || undefined
	const rows = {
		headless: loneThought,
		thread,
		turn,
		// A run the model has written after takes no more actions, though its turn still works.
		turnLive: liveLine,
		workDisclosures,
		onWorkDisclosureChange,
		sole: hasOneGroup(thread, entries),
	}
	const planChoice = {
		open: planKey ? workDisclosures?.[planKey] : undefined,
		onOpenChange:
			planKey && onWorkDisclosureChange
				? (open: boolean) => onWorkDisclosureChange(planKey, open)
				: undefined,
	}
	const plan =
		planTurn === turn ? (
			<PlanRow
				tasks={thread.tasks}
				turnLive={live}
				{...planChoice}
				moreKey={workDisclosureKey(turn, 'plan-more')}
				changes={changes}
			/>
		) : (
			<PlanTouched changes={changes} {...planChoice} />
		)
	const planBox = planOutside && (
		<PlanBox tasks={thread.tasks} turnLive={live} moreKey={workDisclosureKey(turn, 'plan-more')} />
	)
	if (!folded)
		return (
			<>
				{planBox}
				{planAt >= 0 && !planOutside && plan}
				<RedirectNotes thread={thread} entries={entries} />
			</>
		)
	if (loneRepeat) {
		const key = workDisclosureKey(turn, `repeat:${entryKey(loneRepeat[0] as TimelineEntry)}`)
		return (
			<>
				{planBox}
				<div ref={box} className="turn-activity turn-activity-lone" data-activity-turn={turn}>
					<div className="activity-block">
						<div className="tool-list" data-timeline-turn={turn}>
							<RepeatRow
								thread={thread}
								entries={loneRepeat}
								title={lineTime}
								open={key ? workDisclosures?.[key] : undefined}
								onOpenChange={
									key && onWorkDisclosureChange
										? (open) => onWorkDisclosureChange(key, open)
										: undefined
								}
							>
								{loneRepeat.map((entry) => (
									<Entry key={entryKey(entry)} entry={entry} thread={thread} quiet />
								))}
							</RepeatRow>
						</div>
					</div>
				</div>
				<RedirectNotes thread={thread} entries={entries} />
			</>
		)
	}
	if (rowAlone)
		return (
			<>
				{planBox}
				<div
					ref={box}
					className="turn-activity turn-activity-lone"
					data-activity-turn={turn}
					data-live={liveAction ? '' : undefined}
					title={lineTime}
				>
					<div className="activity-block">
						{(liveAction ? shown : [rowAlone]).map((entry) =>
							// Thoughts keep their place before or after the call.
							entry !== rowAlone ? (
								<Entry key={entryKey(entry)} entry={entry} thread={thread} quiet />
							) : (
								<div
									key={entryKey(rowAlone)}
									className="tool-list"
									data-timeline-turn={rowAlone.turn}
									data-transcript-entry-key={transcriptEntryKey(rowAlone)}
								>
									<ToolTranscriptRow
										thread={thread}
										id={rowAlone.id}
										lineTitle={lineTime}
										quiet
										live={
											liveAction
												? {
														mark: indicator && (
															<WorkMark className="live-mark" state={indicator.mark} />
														),
														clock: elapsed && (
															<span className="turn-activity-elapsed">· {elapsed}</span>
														),
													}
												: undefined
										}
									/>
								</div>
							),
						)}
					</div>
				</div>
				<RedirectNotes thread={thread} entries={entries} />
			</>
		)
	return (
		<>
			{planBox}
			<Collapsible
				ref={box}
				className="turn-activity"
				// Fold when the model writes, not after it: folding later shrinks the page under a reader at the end.
				open={blockOpen}
				onOpenChange={setBlockOpen}
				data-activity-turn={turn}
				// No choice yet, so any fold is the work finishing: it settles at once, in the same frame the words land.
				data-automatic={(controlled ? savedOpen : chosenOpen) === undefined ? '' : undefined}
			>
				<CollapsibleTrigger
					className="activity-trigger"
					aria-label={[
						elapsed ? `${label} for ${elapsed}` : took ? `${label} · ${took}` : label,
						...counted,
						...(run?.outcome ? [run.outcome] : []),
						...flags.map((flag) => flag.text),
					].join('. ')}
					title={lineTime}
					data-duration-source={savedDuration ? 'recorded-runtime' : undefined}
					data-live={liveLine ? '' : undefined}
					data-shimmer={indicator?.mark === 'running' ? '' : undefined}
					data-sentence={sentence ? '' : undefined}
				>
					<span className="activity-text">
						{indicator ? (
							<WorkMark className="live-mark" state={indicator.mark} />
						) : (
							// The line was live and no longer is: the mark's room closes and the words move with it.
							marked.current && (
								<WorkMark className="live-mark live-mark-closing" onClosed={unmark} />
							)
						)}
						{/* The words and what goes with them are one piece; the flags wrap under it as a whole
						    where the two do not fit beside each other. */}
						<span className="activity-words">
							<PhaseLabel label={label} animate={animate} live={liveLine} />
							{/* Owner decision (2026-12-06): one time on the line, the turn's total; a running
							    step has no clock of its own. */}
							{elapsed && <span className="turn-activity-elapsed">· {elapsed}</span>}
							{fold?.duration && (
								<span className="turn-activity-elapsed" aria-hidden="true">
									· {fold.duration}
								</span>
							)}
							{added || removed ? (
								<span className="turn-activity-counts">
									{added ? (
										<span className="turn-activity-added" data-tone="added">
											+{added}
										</span>
									) : null}
									{removed ? (
										<span className="turn-activity-removed" data-tone="removed">
											−{removed}
										</span>
									) : null}
								</span>
							) : null}
							{run?.outcome && (
								<span className="turn-activity-elapsed" aria-hidden="true">
									· {run.outcome}
								</span>
							)}
						</span>
						<AttentionFlags flags={flags} />
					</span>
					<FoldChevron />
				</CollapsibleTrigger>
				{!blockOpen && <StepPictures thread={thread} entries={shown} />}
				<CollapsiblePanel keepMounted>
					<DisclosureContext.Provider value={inside}>
						<div className="activity-entries" data-lone-thought={loneThought || undefined}>
							<div className="activity-block">
								{planAt < 0 || planOutside ? (
									<ActivityEntries {...rows} entries={entries} />
								) : (
									<>
										<ActivityEntries {...rows} entries={entries.slice(0, planAt)} />
										{plan}
										<ActivityEntries {...rows} entries={entries.slice(planAt)} />
									</>
								)}
							</div>
						</div>
					</DisclosureContext.Provider>
				</CollapsiblePanel>
			</Collapsible>
			<RedirectNotes thread={thread} entries={entries} />
		</>
	)
}

/** What the person typed when they declined, so it is drawn as their own message. */
function RedirectNotes({ thread, entries }: { thread: ThreadState; entries: TimelineEntry[] }) {
	return redirectNotes(thread, entries).map((note) => (
		<Message key={note.id} from="user" className="message user redirect-note">
			<span className="redirect-note-lead">You asked Namzu to do this instead:</span>
			<MessageContent className="message-bubble">
				<PersonText text={note.text} />
			</MessageContent>
		</Message>
	))
}

/** The words a person typed when they declined a change and said what to do instead. */
export function redirectNotes(
	thread: ThreadState,
	entries: TimelineEntry[],
): { id: string; text: string }[] {
	return entries.flatMap((entry) => {
		if (entry.kind !== 'tool') return []
		const note = toolTranscriptPresentation(thread, entry.id)?.note
		return note ? [{ id: entry.id, text: note }] : []
	})
}

/**
 * Says a new failure or refusal of the running turn to a screen reader, wherever focus is: the
 * flag on the work line is silent until someone goes there. Apart from the step's words and the
 * clock, so it speaks only when the flags change.
 */
function FailureAnnouncement({ thread }: { thread: ThreadState }) {
	const flags =
		thread.running && thread.stopReason === undefined
			? attentionFlags(
					turnAttention(
						thread,
						thread.timeline.filter((entry) => entry.turn === thread.turn),
					),
				)
			: []
	return (
		<output className="transcript-visually-hidden" aria-live="polite">
			{flags.map((flag) => flag.text).join('. ')}
		</output>
	)
}

function LiveStatus({
	thread,
	animate,
	now,
	headerEntries,
}: {
	thread: ThreadState
	animate: boolean
	now: number
	/** The work a header above names the step of; this row then only says it to a screen reader. */
	headerEntries: TimelineEntry[] | undefined
}) {
	const provider = useContext(ProviderNameContext)
	const slow = useContext(SlowReplyContext)
	const stopping = useContext(StoppingContext)
	const phase = threadPhase(thread)
	const sentAt = sendingSince(thread)
	const waiting = phase !== 'idle' && thread.providerWait !== undefined
	// A wait for the provider is never hidden behind a step's name.
	// A question or a plan that waits has a row that says so: the wait is not said twice.
	const asked =
		phase === 'waiting' &&
		thread.activeToolIds.some((id) => {
			const tool = thread.tools[id]
			return tool?.status === 'pending' && isDecisionTool(tool)
		})
	const hidden = asked || (headerEntries !== undefined && !waiting)
	// The running action is named here even under a work header: the header is silent to a screen
	// reader, so this row says its words, out of sight. Under one it looks where the header looks.
	const terse = useTranscriptDetail() === 'answers'
	const step =
		!terse && (headerEntries || phase === 'tools')
			? liveStep(
					thread,
					headerEntries ?? thread.timeline.filter((entry) => entry.turn === thread.turn),
				)
			: undefined
	const indicator = liveIndicator(thread, { step, slow, now, provider, stopping, terse })
	// A new work header starts with its own step, so this row does not hold the one before.
	const first = headerEntries?.[0]
	const words = useLineWords(indicator, `${thread.turn}:${first ? entryKey(first) : ''}:${terse}`)
	const total =
		sentAt !== undefined ? Math.max(0, now - sentAt) : turnActiveMs(thread, thread.turn, now)
	const elapsed =
		indicator.clock && total !== undefined && total >= SHOWN_ELAPSED_MS
			? elapsedLabel(total)
			: undefined
	// About how much the model has written in this turn, once the clock is up; not while it waits.
	const written =
		elapsed && sentAt === undefined && !hidden && !waiting ? writtenLabel(thread) : undefined
	// The row keeps its last look while its room closes.
	const look = { words, elapsed, written, mark: indicator.mark, subject: indicator.subject }
	const last = useRef(look)
	if (indicator.present) last.current = look
	const shown = last.current
	// The countdown changes every second; what is announced, and what brightens, does not.
	const spoken = waiting || !words ? indicator.spoken : words
	const ref = useRef<HTMLOutputElement>(null)
	useTranscriptPhaseMotion(
		ref,
		indicator.present ? (waiting ? spoken : (words ?? '')) : undefined,
		animate,
		true,
	)
	return (
		<output
			ref={ref}
			className={`working${shown.mark === 'waiting' ? ' waiting' : ''}${waiting ? ' working-wait' : ''}${hidden ? ' transcript-status-only' : ''}`}
			aria-live={indicator.present ? 'polite' : 'off'}
			aria-hidden={!indicator.present}
			inert={!indicator.present}
			data-words={shown.words ? '' : undefined}
			data-subject={shown.subject ? '' : undefined}
			data-transcript-phase={
				indicator.present ? (sentAt !== undefined ? 'working' : phase) : undefined
			}
		>
			{!hidden && <WorkMark state={shown.mark} />}
			<span className="transcript-visually-hidden">{indicator.present ? spoken : ''}</span>
			<span className="working-label transcript-phase-label" aria-hidden="true">
				<span className="transcript-phase-text">
					{shown.words}
					{/* A wait's line wraps as one run of text, so the time stays with the words. */}
					{waiting && shown.elapsed && !hidden && `\u00a0·\u00a0${shown.elapsed}`}
				</span>
			</span>
			{shown.elapsed && !hidden && !waiting && (
				<span className="working-elapsed" aria-hidden="true">
					{shown.elapsed}
				</span>
			)}
			{shown.written && !hidden && (
				<span className="working-elapsed working-written" aria-hidden="true">
					· {shown.written}
				</span>
			)}
		</output>
	)
}

interface TurnGroupProps {
	sessionId?: string | null
	readSavedOutput?: ActivityActions['readSavedOutput']
	thread: ThreadState
	delegation?: DelegationActions
	group: ReturnType<typeof transcriptTurns>[number]
	/** Entry key to the time of the date separator drawn above that entry. */
	separators: Record<string, number>
	/** Entry key to the settled reply's action row. */
	actions: Record<string, ReactNode>
	changes: ReturnType<typeof turnChanges> extends Map<number, infer Value>
		? Value | undefined
		: never
	live: boolean
	/** Why an earlier turn has no whole reply, when the person or a lost process left it so. */
	left: string | undefined
	/** What became of a reply a model declined. */
	refusal: string | undefined
	/** A finished turn away from the end; the browser may skip drawing it while it is off screen. */
	deferred: boolean
	/** The last turn of a conversation that is at rest. */
	newest: boolean
	animate: boolean
	now: number
	workDisclosures?: WorkDisclosureChoices
	undoKept?: Record<string, number>
	/** Absent when the caller offers nothing to do; the same function for the life of the transcript. */
	onWorkDisclosureChange?: (key: string, open: boolean) => void
	onOpenTurnChanges?: (path: string | undefined, turn: number) => void
	onOpenChangedFile?: (path: string) => void
	/** Leads from a "sent to a Pal" line to that Pal's messages; the same function for the life of the transcript. */
	onOpenPalInbox?: (palName: string) => void
	onUndoTurn?: (turnId: string) => void
	onRedoTurn?: (turnId: string) => void
	/** Copies the result line's summary; the same function for the life of the transcript. */
	onCopySummary?: (text: string) => void
	projectRoot?: string
	/** The latest turn that touched the plan. */
	planTurn?: number
	/** The stop row under the transcript carries this turn's time, so the turn draws no clock of its own. */
	clockShownBelow: boolean
	/** Posted scheduled results that belong before a later turn of the group, by segment index. */
	within?: ReadonlyMap<number, ReactNode> | undefined
	/** Set on the one group the unread line belongs to: the message it stands before. */
	unreadAt?: { at: number; seen: number } | undefined
}

function shallowEqual(a: object | undefined, b: object | undefined): boolean {
	if (a === b) return true
	if (!a || !b) return false
	const left = a as Record<string, unknown>
	const right = b as Record<string, unknown>
	const keys = Object.keys(left)
	return (
		keys.length === Object.keys(right).length &&
		keys.every((key) => Object.is(left[key], right[key]))
	)
}

/**
 * A turn that is not being written redraws only when its own rows' data changes, so a streamed
 * delta in the last turn no longer reconciles every earlier turn.
 */
const TurnGroupView = memo(function TurnGroupView({
	thread,
	delegation,
	sessionId,
	readSavedOutput,
	group,
	separators,
	actions,
	changes,
	live,
	left,
	refusal,
	deferred,
	animate,
	now,
	workDisclosures,
	onWorkDisclosureChange,
	onOpenTurnChanges,
	onOpenChangedFile,
	onOpenPalInbox,
	projectRoot,
	planTurn,
	clockShownBelow,
	newest,
	within,
	unreadAt,
}: TurnGroupProps) {
	const actionsValue = useMemo<ActivityActions>(
		() => ({
			changes,
			projectRoot,
			onOpenTurnChanges: onOpenTurnChanges && ((path) => onOpenTurnChanges(path, group.turn)),
			onOpenChangedFile,
			delegation,
			readSavedOutput,
			sessionId: sessionId ?? undefined,
		}),
		[
			changes,
			projectRoot,
			onOpenTurnChanges,
			onOpenChangedFile,
			readSavedOutput,
			sessionId,
			group.turn,
			delegation,
		],
	)
	// Where the reply's file links go follows what its message asked for.
	const askedBy = group.segments[0]?.user.find((entry) => entry.kind === 'message')
	const turnFiles = useTurnFiles(
		askedBy?.kind === 'message' ? thread.messages[askedBy.index]?.text : undefined,
	)
	// A woken turn is merged into the turn before it; what ended the reply is the last one's.
	const firstTurn = thread.turns[group.turn]
	const turn = thread.turns[group.lastTurn]
	const jobs = useContext(BackgroundJobsContext)
	// In a project chat each thread a request started is a card under it, not a row in the work.
	const threadCards = useContext(ThreadCardsContext) !== null
	const level = useTranscriptDetail()
	const thoughts = level === 'everything'
	// A turn whose message the engine never received has no saved reply to try again.
	const unsentTurn = group.segments.some((segment) =>
		segment.user.some((entry) => entry.kind === 'message' && thread.messages[entry.index]?.unsent),
	)
	const described =
		!live && !clockShownBelow && (turn?.error || turn?.stopReason === 'error')
			? describeFailure(turn.error || unfinishedReply, undefined, {
					failure: turn.failure,
					at: turn.endedAt ?? turn.endedTime?.at,
				})
			: undefined
	const failure = described && unsentTurn ? withoutSavedClaim(described) : described
	const retry = turn?.stopReason === 'error' && failure?.actions.includes('try-again')
	const clock = replyClock(thread, group, live)
	// A file's card hangs under the reply that came to it, never under a note written on the way,
	// nor above a message the person sent while the reply ran: what is above it came before.
	const answerFrom = group.segments.reduce(
		(from, segment, index) => (segment.user.length ? index : from),
		0,
	)
	const answerMessages = group.segments
		.slice(answerFrom)
		.flatMap((segment) => segment.closing)
		.flatMap((entry) =>
			entry.kind === 'message'
				? [
						{
							index: entry.index,
							text: thread.messages[entry.index]?.text ?? '',
						},
					]
				: [],
		)
	const outputs = useTurnOutputCards(
		thread,
		[...new Set([group.turn, ...group.segments.flatMap((segment) => segment.turn ?? [])])],
		answerMessages,
	)
	const headings = useId()
	// Owner decision (2026-12-06): with cards under the reply, its action row comes after them.
	const footerBelow =
		!live && (outputs.cards.length > 0 || outputs.files.length > 0) && clock !== undefined
	const clockEntry = clock?.at === 'answer' ? clock.entry : undefined
	const finishedBefore = finishedWorkBefore(
		thread,
		group,
		delegation?.live,
		jobs?.known ? jobs.jobs : undefined,
	)
	const columns = replyColumns({
		thoughts,
		terse: level === 'answers',
		group,
		thread,
		separators,
		finishedBefore,
		delegation,
		actions,
		clock,
		footerBelow,
		animate,
		now,
		planTurn,
		workDisclosures,
		onWorkDisclosureChange,
		onOpenPalInbox,
		threadCards,
		within,
	})
	// The line goes before the whole reply when none of it was seen, else before the first new part.
	let lineBefore: string | undefined
	if (unreadAt)
		for (const column of columns) {
			if (column.side !== 'assistant') continue
			// The first of them may be a note folded into the work: the line stands before the next words.
			const at = column.pieces.findIndex(
				(piece) => piece.message !== undefined && piece.message >= unreadAt.at,
			)
			if (at < 0) continue
			if (
				column.pieces.some((piece) => (piece.message ?? Number.MAX_SAFE_INTEGER) <= unreadAt.seen)
			)
				column.pieces.splice(at, 0, { key: 'unread', node: <UnreadSeparator key="unread" /> })
			else lineBefore = column.key
			break
		}
	const clockMessage =
		clockEntry?.kind === 'message' ? thread.messages[clockEntry.index] : undefined
	// With cards under the reply, a summary made after it follows them and the buttons.
	const lastColumn = columns.at(-1)
	let after: ColumnPiece[] = []
	if (footerBelow && lastColumn?.side === 'assistant') {
		let end = lastColumn.pieces.length
		while (lastColumn.pieces[end - 1]?.aside) end--
		after = lastColumn.pieces.splice(end)
	}
	// The newest reply keeps its buttons in view, once it is whole: not while it is written, nor
	// while an agent it started is still at work. Only an agent known to run now counts, so a saved
	// step that never heard of its end does not hold the buttons back.
	const resting =
		newest &&
		!live &&
		!group.segments.some((segment) =>
			segment.activity.some((entry) => {
				if (entry.kind !== 'tool') return false
				const tool = thread.tools[entry.id]
				if (!tool) return false
				const child =
					tool.childSessionId ??
					(tool.facts?.kind === 'delegate' ? tool.facts.childSessionId : undefined)
				return delegation?.live?.get(child ? `session:${child}` : `tool:${tool.toolCallId}`)
					?.running
			}),
		)
	return (
		<ProjectFilesContext.Provider value={turnFiles}>
			<ActivityActionsContext.Provider value={actionsValue}>
				<AttachmentSessionContext.Provider value={sessionId}>
					<div
						className="transcript-turn"
						data-transcript-turn={group.turn}
						data-transcript-live={live ? '' : undefined}
						// Only the reply being written is busy: the status and failure announcements are
						// outside it and are still read.
						aria-busy={live || undefined}
						data-transcript-deferred={deferred && !live ? '' : undefined}
					>
						{firstTurn?.wakeRunId && <WorkflowEndLine runId={firstTurn.wakeRunId} />}
						{columns.map((column, at) => [
							column.key === lineBefore ? <UnreadSeparator key="unread" /> : null,
							column.side === 'user' ? (
								<TurnHeadingContext.Provider key={column.key} value={`${headings}${at}`}>
									<PersonHeading id={`${headings}${at}`} column={column} thread={thread} />
									{column.pieces.map((piece) => piece.node)}
								</TurnHeadingContext.Provider>
							) : (
								<TurnHeadingContext.Provider key={column.key} value={`${headings}${at}`}>
									<ReplyColumn
										column={column}
										thread={thread}
										actions={actions}
										clock={clock}
										footerBelow={footerBelow}
										headingId={`${headings}${at}`}
										replying={live && at === columns.length - 1}
										atRest={resting && at === columns.length - 1}
									/>
								</TurnHeadingContext.Provider>
							),
						])}
						<TurnOutputs ctx={outputs.ctx} cards={outputs.cards} files={outputs.files} />
						{clock?.at === 'turn' &&
							!clockShownBelow &&
							!failure &&
							!left &&
							(hasPublicActivity(group.activity, thread) ||
								hasPublicActivity(group.answer, thread)) && (
								<Message from="assistant" className="message assistant turn-clock">
									<MessageFooter time={clock.time} focusable />
								</Message>
							)}
						{footerBelow && clockEntry?.kind === 'message' && clockMessage && (
							<Message from="assistant" className="message assistant turn-clock reply-footer-below">
								<TurnHeadingContext.Provider
									value={`${headings}${columns.reduce((found, column, at) => (column.side === 'assistant' ? at : found), 0)}`}
								>
									<MessageFooter
										time={clockMessage.time}
										direction={timeRoleOf(clockMessage.role)}
										focusable
										atRest={resting && columns.at(-1)?.side === 'assistant'}
									>
										{clockMessage.text.trim() && replySettled(thread, clockEntry, clockMessage)
											? actions[entryKey(clockEntry)]
											: null}
									</MessageFooter>
								</TurnHeadingContext.Provider>
							</Message>
						)}
						{after.map((piece) => piece.node)}
						{!live && <TurnOutcomeLine outcome={visibleOutcome(thread, group.lastTurn)} />}
						{failure && (
							<TurnRecovery
								past
								failures={[{ ...failure, actions: retry ? ['try-again'] : [] }]}
								time={clock?.at === 'turn' ? clock.time : undefined}
								retrySavedMessage={retry}
								retryUnavailable={
									retry ? 'Only the latest failed reply can be tried again.' : undefined
								}
							/>
						)}
						{refusal && (
							<p className="notice" data-refusal-note>
								{refusal}
							</p>
						)}
						{left && <p className="notice">{left}</p>}
					</div>
				</AttachmentSessionContext.Provider>
			</ActivityActionsContext.Provider>
		</ProjectFilesContext.Provider>
	)
}, turnGroupPropsEqual)

interface ColumnPiece {
	key: string
	node: ReactNode
	/** The message this piece draws, when it is the person's or the reply's own text. */
	text?: Extract<TimelineEntry, { kind: 'message' }>
	/** The message this piece draws, whatever its part in the reply. */
	message?: number
	/** A row about the conversation, not part of what the reply said. */
	aside?: true
}
type TranscriptColumn =
	| { side: 'user'; key: string; pieces: ColumnPiece[] }
	| { side: 'assistant'; key: string; pieces: ColumnPiece[] }

/**
 * Which segments of a group draw a work line. Drawing the group and deciding whether the row under
 * the conversation must speak read the same answer, so there is never a second mark.
 */
function turnRuns(
	group: TurnGroupProps['group'],
	thread: ThreadState,
	/** Threads a request started are cards of their own, taken out of the work. */
	threadCards: boolean,
	/** Only the most detailed level draws the model's thoughts. */
	thoughts: boolean,
) {
	const works = group.segments.map((segment) => {
		const started = threadCards ? startedThreads(segment.activity, thread) : []
		const suggested = threadCards ? suggestionsIn(segment.activity, thread) : []
		const work = thoughts
			? segment.activity
			: segment.activity.filter((entry) => entry.kind !== 'reasoning')
		if (started.length === 0 && suggested.length === 0) return { started, suggested, entries: work }
		const carded = new Set([...started, ...suggested].map((item) => item.entry))
		return { started, suggested, entries: work.filter((entry) => !carded.has(entry)) }
	})
	const turnOf = (segment: (typeof group.segments)[number]) => segment.turn ?? group.turn
	const folded = works.map((work) => hasRunRows(work.entries, thread))
	const working = thread.running && thread.stopReason === undefined
	// A thought a relaunch restored without its text keeps a finished turn's work line, when it has
	// no other. A turn still working needs none: the row under the conversation carries its mark.
	group.segments.forEach((segment, index) => {
		if (working && turnOf(segment) === thread.turn) return
		const another = group.segments.some(
			(other, at) => folded[at] && turnOf(other) === turnOf(segment),
		)
		if (!another && works[index]?.entries.some((entry) => entry.kind === 'reasoning'))
			folded[index] = true
	})
	/** The turn's newest work line. */
	const summarises = (index: number) =>
		!group.segments.some(
			(later, at) =>
				at > index && folded[at] && turnOf(later) === turnOf(group.segments[index] ?? later),
		)
	/** The model has written since this run. */
	const answeredAfter = (index: number) =>
		group.segments.some(
			(later, at) =>
				at >= index &&
				turnOf(later) === turnOf(group.segments[index] ?? later) &&
				later.answer.some((entry) => endsRun(thread, entry)),
		)
	return { works, folded, turnOf, summarises, answeredAfter }
}

/** Whether the latest turn's work line, or a question or plan row of it, says it was stopped. */
function saysStopped(
	thread: ThreadState,
	groups: readonly TurnGroupProps['group'][],
	threadCards: boolean,
	detail: TranscriptDetail,
): boolean {
	const line = turnActivityLabel(thread, thread.turn).startsWith('Stopped')
	return groups.some((group) => {
		if (group.lastTurn < thread.turn) return false
		const runs = turnRuns(group, thread, threadCards, detail === 'everything')
		return group.segments.some(
			(segment, index) =>
				runs.turnOf(segment) === thread.turn &&
				((line && runs.folded[index]) ||
					segment.answer.some(
						(entry) =>
							entry.kind === 'tool' &&
							toolTranscriptPresentation(thread, entry.id)?.label.startsWith('Stopped'),
					)),
		)
	})
}

/**
 * A turn as the person reads it: their messages, and between them one column of everything the
 * assistant did and said. Work folds, cards and every piece of reply text sit in that one column,
 * so a reply and the wake-ups that follow it are one message with one footer, not a row of
 * separate messages each reserving room for its own.
 */
function replyColumns({
	group,
	thread,
	separators,
	finishedBefore,
	delegation,
	actions,
	clock,
	footerBelow,
	animate,
	now,
	planTurn,
	workDisclosures,
	onWorkDisclosureChange,
	onOpenPalInbox,
	threadCards,
	thoughts,
	terse,
	within,
}: {
	/** Only the answers are shown: progress notes are folded into the work. */
	terse: boolean
	within?: TurnGroupProps['within']
	group: TurnGroupProps['group']
	thread: ThreadState
	separators: Record<string, number>
	finishedBefore: ReadonlyMap<number, FinishedWork[]>
	delegation?: DelegationActions
	actions: Record<string, ReactNode>
	clock: ReturnType<typeof replyClock>
	footerBelow: boolean
	animate: boolean
	now: number
	planTurn?: number
	workDisclosures?: WorkDisclosureChoices
	onWorkDisclosureChange?: (key: string, open: boolean) => void
	onOpenPalInbox?: (palName: string) => void
	/** Draw the threads a request started as cards under it, outside the folded work. */
	threadCards: boolean
	/** Draw the model's thoughts among the steps. */
	thoughts: boolean
}): TranscriptColumn[] {
	const clockEntry = clock?.at === 'answer' ? clock.entry : undefined
	const streamingMessage = narrationBeingWritten(thread)
	const written = writingMessage(thread)
	// Where each turn first touched its plan: the run that holds that call draws it.
	const planEntries = new Map<number, TimelineEntry>()
	for (const segment of group.segments)
		for (const entry of segment.activity) {
			const turn = segment.turn ?? group.turn
			if (!planEntries.has(turn) && isTaskEntry(thread, entry)) planEntries.set(turn, entry)
		}
	const columns: TranscriptColumn[] = []
	const push = (side: 'user' | 'assistant', piece: ColumnPiece) => {
		const last = columns.at(-1)
		// A reply is one message however many parts it has; what was sent is a message each.
		if (side === 'assistant' && last?.side === side) last.pieces.push(piece)
		else columns.push({ side, key: piece.key, pieces: [piece] })
	}
	const { works, folded, turnOf, summarises, answeredAfter } = turnRuns(
		group,
		thread,
		threadCards,
		thoughts,
	)
	group.segments.forEach((segment, index) => {
		const segmentTurn = turnOf(segment)
		const segmentKey = segment.user[0]
			? entryKey(segment.user[0])
			: segment.activity[0]
				? entryKey(segment.activity[0])
				: segment.answer[0]
					? entryKey(segment.answer[0])
					: `${group.turn}:${index}`
		const results = within?.get(index)
		if (results)
			push('assistant', {
				key: `${segmentKey}:results`,
				node: <Fragment key={`${segmentKey}:results`}>{results}</Fragment>,
			})
		for (const entry of segment.user)
			push('user', {
				key: entryKey(entry),
				...(entry.kind === 'message' ? { text: entry, message: entry.index } : {}),
				node: (
					<Fragment key={entryKey(entry)}>
						{entryKey(entry) in separators && (
							<DateSeparator at={separators[entryKey(entry)] as number} />
						)}
						<Entry entry={entry} thread={thread} action={actions[entryKey(entry)]} />
					</Fragment>
				),
			})
		const work = works[index] as (typeof works)[number]
		const drawsPlan = segment.activity.some((entry) => entry === planEntries.get(segmentTurn))
		const redirected = redirectNotes(thread, work.entries).length > 0
		const anchor =
			(terse ? segment.activity.find((entry) => entry.kind !== 'message') : undefined) ??
			segment.activity[0]
		if (folded[index] || drawsPlan || redirected)
			push('assistant', {
				key: `${segmentKey}:activity`,
				node: (
					<TurnActivity
						key={`${segmentKey}:activity`}
						thread={thread}
						turn={segmentTurn}
						entries={work.entries}
						disclosureKey={anchor ? workDisclosureKey(segmentTurn, entryKey(anchor)) : undefined}
						workDisclosures={workDisclosures}
						onWorkDisclosureChange={onWorkDisclosureChange}
						ownsTurnSummary={summarises(index)}
						sole={
							!group.segments.some(
								(other, at) => at !== index && folded[at] && turnOf(other) === segmentTurn,
							)
						}
						folded={folded[index] as boolean}
						drawsPlan={drawsPlan}
						answered={answeredAfter(index)}
						animate={animate}
						now={now}
						planTurn={planTurn}
					/>
				),
			})
		if (work.started.length > 0)
			push('assistant', {
				key: `${segmentKey}:threads`,
				node: <ThreadCards key={`${segmentKey}:threads`} threads={work.started} />,
			})
		for (const suggestion of work.suggested)
			push('assistant', {
				key: `${segmentKey}:suggested:${suggestion.id}`,
				node: (
					<ThreadSuggestions
						key={`${segmentKey}:suggested:${suggestion.id}`}
						id={suggestion.id}
						items={suggestion.items}
					/>
				),
			})
		for (const entry of segment.activity) {
			if (entry.kind !== 'tool') continue
			const view = thread.tools[entry.id]?.view
			if (view?.kind !== 'terminal' || !view.paneFallback) continue
			push('assistant', {
				key: `${entryKey(entry)}:fallback`,
				node: (
					<p key={entry.id} className="notice" data-pane-fallback={view.paneFallback.reason}>
						The Browser pane couldn’t open. Namzu opened its own browser.
					</p>
				),
			})
		}
		// Nothing is drawn for a segment that sent no message to a Pal; an empty piece would still
		// open a column, and with it a gap under the person's message.
		if (palMessageSends(segment.activity, thread).length > 0)
			push('assistant', {
				key: `${segmentKey}:receipts`,
				node: (
					<PalMessageReceipts
						key={`${segmentKey}:receipts`}
						entries={segment.activity}
						thread={thread}
						onOpen={onOpenPalInbox}
					/>
				),
			})
		for (const entry of segment.answer) {
			const finished = entry.kind === 'message' ? finishedBefore.get(entry.index) : undefined
			push('assistant', {
				key: entryKey(entry),
				// The reply's one action row follows its answer, never a note written on the way.
				...(entry.kind === 'message' &&
				thread.messages[entry.index]?.role === 'assistant' &&
				segment.closing.includes(entry)
					? { text: entry }
					: {}),
				...(isDivider(entry) ? { aside: true as const } : {}),
				...(entry.kind === 'message' ? { message: entry.index } : {}),
				node: (
					<Fragment key={entryKey(entry)}>
						{entryKey(entry) in separators && (
							<DateSeparator at={separators[entryKey(entry)] as number} />
						)}
						{finished && finished.length > 0 && (
							<FinishedWorkRow work={finished} delegation={delegation} />
						)}
						<Entry
							entry={entry}
							thread={thread}
							action={actions[entryKey(entry)]}
							part
							streaming={entry.kind === 'message' && entry.index === streamingMessage}
							writing={
								entry.kind === 'message' && entry.index === written?.index ? written : undefined
							}
							showTime={clock?.at === 'answer' && clock.entry === entry}
							footerBelow={footerBelow && clockEntry === entry}
						/>
					</Fragment>
				),
			})
		}
	})
	return columns
}

/** The heading over one sent message: its first words, or that it was files alone. */
function PersonHeading({
	id,
	column,
	thread,
}: { id: string; column: TranscriptColumn; thread: ThreadState }) {
	const said = useContext(SentHeadingContext)
	const entry = column.pieces[0]?.text
	const message = entry ? thread.messages[entry.index] : undefined
	const text = message?.text.trim() ? message.text : undefined
	// A message that draws nothing, as an agent's task shown above its transcript, has no heading.
	if (!message || (!text && !message.attachments?.length)) return null
	return <TurnHeading id={id} who={sentWho(message, said)} text={text} />
}

/** One continuous assistant message: the pieces of a reply, with one footer after the last text. */
function ReplyColumn({
	column,
	thread,
	actions,
	clock,
	footerBelow,
	headingId,
	replying,
	atRest,
}: {
	column: Extract<TranscriptColumn, { side: 'assistant' }>
	thread: ThreadState
	actions: Record<string, ReactNode>
	clock: ReturnType<typeof replyClock>
	footerBelow: boolean
	headingId: string
	/** The reply is still being written here. */
	replying: boolean
	/** This is the newest reply, and it is whole. */
	atRest: boolean
}) {
	const last = [...column.pieces].reverse().find((piece) => {
		const entry = piece.text
		const message = entry ? thread.messages[entry.index] : undefined
		return Boolean(message?.text.trim())
	})
	const entry = last?.text
	const message = entry ? thread.messages[entry.index] : undefined
	const clockEntry = clock?.at === 'answer' ? clock.entry : undefined
	const shown = entry && message && !(footerBelow && clockEntry === entry)
	// The heading quotes the answer from its start, not the latest part of it.
	const said = column.pieces.find(
		(piece) => piece.text && thread.messages[piece.text.index]?.text.trim(),
	)?.text
	const drawn = column.pieces.map((piece) => piece.node)
	if (shown) {
		// A summary made after the reply follows the reply's buttons, which belong to its words. One
		// list, so a row is not drawn anew when the buttons move past it.
		let end = column.pieces.length
		while (column.pieces[end - 1]?.aside) end--
		drawn.splice(
			end,
			0,
			<MessageFooter
				key="footer"
				time={clockEntry === entry ? message.time : undefined}
				direction={timeRoleOf(message.role)}
				focusable
				atRest={atRest}
			>
				{replySettled(thread, entry, message) ? actions[entryKey(entry)] : null}
			</MessageFooter>,
		)
	}
	return (
		<Message from="assistant" className="message assistant reply-column" data-reply-column="">
			<TurnHeading
				id={headingId}
				who={replying ? 'Namzu is replying' : 'Namzu replied'}
				text={replying || !said ? undefined : thread.messages[said.index]?.text}
			/>
			{drawn}
		</Message>
	)
}

/** The box a transcript scrolls in. */
function scrollerOf(node: HTMLElement): HTMLElement | undefined {
	for (let at = node.parentElement; at; at = at.parentElement)
		if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
	return undefined
}

/** A key that goes to the first turn, or to what stands above the first one drawn. */
function leadsAbove(event: KeyboardEvent, first: Element | null): boolean {
	if (event.key === 'Home') return true
	if (event.key !== 'ArrowUp') return false
	return event.metaKey || (event.target instanceof Node && !!first?.contains(event.target))
}

/**
 * How many turns at the start are not drawn yet. It is decided once, when turns first appear. The
 * others join from the nearest up, a few at a time with a painted frame between, so the window
 * answers meanwhile; the words the reader is looking at stay where they are. Whatever looks for a
 * turn that may still be missing has them all drawn first: a search (`every`), a jump
 * (`drawEveryTurn`), a key that leads above.
 */
function useTurnsHeldBack(
	ref: { current: HTMLDivElement | null },
	thread: ThreadState,
	turns: TranscriptTurn[],
	tail: { from?: string } | undefined,
	unread: TranscriptTurn | undefined,
	every: boolean,
): { held: number; first: number } {
	const [joined, setJoined] = useState(0)
	const decided = useRef<number | undefined>(undefined)
	if (decided.current === undefined && turns.length > 0) {
		// A running reply's new rows are animated in; rows that only come late must not look new.
		let count =
			tail && !thread.running ? turnsHeldBack(thread, turns, window.innerHeight, tail.from) : 0
		// The line of what is new is above what is read: it is drawn from the start.
		if (unread) count = Math.min(count, Math.max(0, turns.indexOf(unread) - 1))
		decided.current = count
	}
	if (every && decided.current) decided.current = 0
	const first = decided.current ?? 0
	const held = Math.max(0, first - joined)
	const shown = useRef(held)
	const place = useRef<{ turn: HTMLElement; top: number } | undefined>(undefined)
	// Read while the turns that join are not in the document yet.
	if (held < shown.current) {
		const turn = ref.current?.querySelector<HTMLElement>('.transcript-turn')
		if (turn) place.current = { turn, top: turn.getBoundingClientRect().top }
	}
	useLayoutEffect(() => {
		shown.current = held
		const kept = place.current
		place.current = undefined
		if (!kept?.turn.isConnected) return
		const moved = kept.turn.getBoundingClientRect().top - kept.top
		const scroller = moved ? scrollerOf(kept.turn) : undefined
		if (scroller) scroller.scrollTop += moved
	}, [held])
	const holding = held > 0
	useLayoutEffect(() => {
		// Heights are guessed from the length of the words, and a long link or a cut line takes less.
		// Turns that leave nothing to scroll cannot stay put as others join above: all are drawn now.
		const scroller = holding && ref.current ? scrollerOf(ref.current) : undefined
		if (scroller && scroller.scrollHeight <= scroller.clientHeight)
			setJoined(Number.POSITIVE_INFINITY)
	}, [holding, ref])
	useEffect(() => {
		const node = ref.current
		if (!holding || !node) return
		let over = false
		let frame = 0
		let timer: number | undefined
		let count = firstPiece
		let pauses = 0
		const join = (more: number) => flushSync(() => setJoined((before) => before + more))
		const drawAll = () => join(Number.POSITIVE_INFINITY)
		const next = () => {
			// A frame, then a task after it: what was drawn last has been painted by then.
			frame = requestAnimationFrame(() => {
				timer = window.setTimeout(() => {
					const began = performance.now()
					join(count)
					count = nextPiece(count, performance.now() - began)
					if (!over && pauses === 0) next()
				})
			})
		}
		const stop = () => {
			cancelAnimationFrame(frame)
			window.clearTimeout(timer)
		}
		next()
		const release = holdsTurnsBack(node, drawAll, () => {
			pauses++
			stop()
			return () => {
				if (--pauses === 0 && !over) next()
			}
		})
		const onKey = (event: KeyboardEvent) => {
			const { target } = event
			const here = target === document.body || scrollerOf(node)?.contains(target as Node)
			if (here && leadsAbove(event, node.querySelector('.transcript-turn'))) drawAll()
		}
		window.addEventListener('keydown', onKey, true)
		return () => {
			over = true
			release()
			stop()
			window.removeEventListener('keydown', onKey, true)
		}
	}, [holding, ref])
	return { held, first }
}

function turnGroupPropsEqual(previous: TurnGroupProps, next: TurnGroupProps): boolean {
	if (
		previous.live !== next.live ||
		previous.delegation !== next.delegation ||
		previous.left !== next.left ||
		previous.refusal !== next.refusal ||
		previous.deferred !== next.deferred ||
		previous.animate !== next.animate ||
		previous.now !== next.now ||
		previous.changes !== next.changes ||
		previous.projectRoot !== next.projectRoot ||
		previous.readSavedOutput !== next.readSavedOutput ||
		previous.sessionId !== next.sessionId ||
		previous.workDisclosures !== next.workDisclosures ||
		// The caller builds this record anew on every render.
		!shallowEqual(previous.undoKept, next.undoKept) ||
		previous.onWorkDisclosureChange !== next.onWorkDisclosureChange ||
		previous.onOpenTurnChanges !== next.onOpenTurnChanges ||
		previous.onOpenChangedFile !== next.onOpenChangedFile ||
		previous.onOpenPalInbox !== next.onOpenPalInbox ||
		previous.onUndoTurn !== next.onUndoTurn ||
		previous.onRedoTurn !== next.onRedoTurn ||
		previous.onCopySummary !== next.onCopySummary ||
		previous.planTurn !== next.planTurn ||
		previous.clockShownBelow !== next.clockShownBelow ||
		previous.newest !== next.newest ||
		previous.within !== next.within ||
		previous.unreadAt?.at !== next.unreadAt?.at ||
		previous.unreadAt?.seen !== next.unreadAt?.seen ||
		!shallowEqual(previous.separators, next.separators)
	)
		return false
	const keys = Object.keys(next.actions)
	if (
		keys.length !== Object.keys(previous.actions).length ||
		!keys.every((key) => renderedEqual(previous.actions[key], next.actions[key]))
	)
		return false
	return turnInputsUnchanged(previous, next)
}

export function Transcript({
	thread: given,
	delegation,
	sessionId,
	animate = false,
	renderMessageAction,
	renderPromptAction,
	renderStoppedEdit,
	renderUnsentAction,
	workDisclosures,
	onWorkDisclosureChange,
	onOpenTurnChanges,
	onOpenChangedFile,
	onOpenPalInbox,
	onUndoTurn,
	onRedoTurn,
	onCopySummary,
	undoKept,
	projectRoot,
	closedWhileRunning = false,
	threadNews,
	threadNewsNoun = 'Agent',
	onContinueStopped,
	stopShownBelow = false,
	dateSeparators = true,
	scheduledResults,
	scheduledResultsProblem,
	onOpenScheduledRun,
	past = false,
	requestObserved = true,
	stopping = false,
	summarising = false,
	messageNavigation = true,
	modelFacts,
	unread,
	onPastEnd,
	tail,
	every = false,
}: {
	/** Where the replies the reader has not seen begin. */
	unread?: UnreadAt
	/** Down on the last message: the keyboard goes on to the message box. */
	onPastEnd?: () => boolean
	thread: ThreadState
	/** The names behind model ids, for the line where the model or effort changed. */
	modelFacts?: ModelFacts
	/**
	 * Whether Up and Down move between this transcript's messages. A transcript that is one page of
	 * a longer one leaves them alone: the pages share a scroller and each would number all of them.
	 */
	messageNavigation?: boolean
	/**
	 * Draw the end of a long conversation first and the rest right after: the reader is at the end,
	 * or on the message `from`, which is then drawn first with what follows it. Absent, the whole
	 * conversation is drawn at once.
	 */
	tail?: { from?: string }
	/** Something looks through the whole conversation: no turn of it is held back. */
	every?: boolean
	/** Earlier messages loaded above the conversation: nothing of what is happening now is drawn. */
	past?: boolean
	/** False where the reply's request cannot be watched: no line then says it is still awaited. */
	requestObserved?: boolean
	/** The person asked the running reply to stop; its line says no thought while it ends. */
	stopping?: boolean
	/** The person asked for a summary and it is being made: its row runs at the end. */
	summarising?: boolean
	delegation?: DelegationActions
	/** Null while the conversation is drawn and not opened yet. */
	sessionId?: string | null
	animate?: boolean
	renderMessageAction?: (message: ChatMessage, key: string, text: string) => ReactNode
	renderPromptAction?: (message: ChatMessage, userOrdinal: number) => ReactNode
	/**
	 * The way to change a message whose reply was stopped before anything came, drawn beside the
	 * "Stopped." line. Absent, or nothing returned, where the message cannot be changed.
	 */
	renderStoppedEdit?: (message: ChatMessage) => ReactNode
	/** The action under a message the engine never received (Send again). */
	renderUnsentAction?: (message: ChatMessage) => ReactNode
	workDisclosures?: WorkDisclosureChoices
	onWorkDisclosureChange?: (key: string, open: boolean) => void
	/** Receipt ids of the edits one reply made; without it no per-reply edit card shows. */
	onOpenTurnChanges?: (path: string | undefined, turn: number) => void
	/** Shows an edited file in the side panel; absent when the project's files are not available. */
	onOpenChangedFile?: (path: string) => void
	/** Opens a Pal's messages by its name, from the line that says a message was sent to it. */
	onOpenPalInbox?: (palName: string) => void
	/** Opens the undo dialog for a reply by its journal turn id; absent where the CLI cannot undo. */
	onUndoTurn?: (turnId: string) => void
	onRedoTurn?: (turnId: string) => void
	/** Copies a reply's result summary to the clipboard; absent hides "Copy summary". */
	onCopySummary?: (text: string) => void
	/** Files a partly undone reply still has to finish, by turn id. */
	undoKept?: Record<string, number>
	/** The conversation's folder; relative paths in action rows show in full against it. */
	projectRoot?: string
	/** The window was closed while the latest reply ran, which is why it stopped. */
	closedWhileRunning?: boolean
	/** Threads that ended or wrote while no reply was started for them. */
	threadNews?: readonly ThreadNews[]
	/** What this chat calls them: "Thread" in a project chat. */
	threadNewsNoun?: 'Thread' | 'Agent'
	/**
	 * Asks Namzu to carry on after such a stop. It sends a new message: the stopped reply cannot be
	 * resumed. Absent where a message cannot be sent now.
	 */
	onContinueStopped?: () => void
	/**
	 * The latest reply's stop is drawn under the transcript with its own time and actions. Its turn
	 * then draws no clock of its own: a second time row would only open a gap above the stop.
	 */
	stopShownBelow?: boolean
	dateSeparators?: boolean
	/**
	 * Results scheduled tasks posted here, oldest first. Each is drawn before the first turn that
	 * began after it; none is a message of the conversation.
	 */
	scheduledResults?: readonly ScheduleResultAnswer[]
	/** Why posted results cannot be shown. */
	scheduledResultsProblem?: string
	onOpenScheduledRun?: (result: ScheduleResultAnswer) => void
}) {
	const readSavedOutput = useSavedToolOutput(sessionId ?? undefined)
	const ref = useRef<HTMLDivElement>(null)
	// A call that waits for permission has a row before the engine draws one.
	const thread = useMemo(() => (past ? given : withWaitingCalls(given)), [given, past])
	// What was opened or shut while the conversation is on screen. The saved record keeps only the
	// newest few, so without this an older choice would undo itself as new ones are made.
	const [chosen, setChosen] = useState<Record<string, boolean>>({})
	// The saved choices are a short list; one seen while this conversation is up is not lost when
	// a newer choice pushes it out of that list.
	const seen = useRef<Record<string, boolean>>({})
	const choices = useMemo(() => {
		seen.current = { ...seen.current, ...workDisclosures }
		return { ...seen.current, ...chosen }
	}, [workDisclosures, chosen])
	useTranscriptEntryMotion(ref, thread, animate)
	useMessageRows(ref, !past && messageNavigation, onPastEnd)
	// Set after a drawing of the conversation as it stands, so only what arrives after it is paced
	// from its start.
	const arrived = useRef(false)
	useEffect(() => {
		arrived.current = animate
	})
	// The caller builds these handlers anew on every render. A settled turn must not redraw for
	// that, so each is passed as one function that calls the newest one.
	const handlers = useRef({
		onWorkDisclosureChange,
		onOpenTurnChanges,
		onOpenChangedFile,
		onOpenPalInbox,
		onUndoTurn,
		onRedoTurn,
		onCopySummary,
	})
	handlers.current = {
		onWorkDisclosureChange,
		onOpenTurnChanges,
		onOpenChangedFile,
		onOpenPalInbox,
		onUndoTurn,
		onRedoTurn,
		onCopySummary,
	}
	const stable = useMemo(
		() => ({
			onWorkDisclosureChange: (key: string, open: boolean) => {
				setChosen((was) => ({ ...was, [key]: open }))
				handlers.current.onWorkDisclosureChange?.(key, open)
			},
			onOpenTurnChanges: (path: string | undefined, turn: number) =>
				handlers.current.onOpenTurnChanges?.(path, turn),
			onOpenChangedFile: (path: string) => handlers.current.onOpenChangedFile?.(path),
			onOpenPalInbox: (palName: string) => handlers.current.onOpenPalInbox?.(palName),
			onUndoTurn: (turnId: string) => handlers.current.onUndoTurn?.(turnId),
			onRedoTurn: (turnId: string) => handlers.current.onRedoTurn?.(turnId),
			onCopySummary: (text: string) => handlers.current.onCopySummary?.(text),
		}),
		[],
	)
	const disclosureStore = useMemo(
		() => ({ choices, choose: stable.onWorkDisclosureChange }),
		[choices, stable],
	)
	// While a message is on its way the reply before it says nothing more under the transcript.
	const sending = thread.messages.at(-1)?.sending === true
	const notice =
		!past && !thread.running && !sending && thread.stopReason !== 'abandoned'
			? turnNotice(thread, closedWhileRunning)
			: undefined
	const detail = useTranscriptDetail()
	const groups = transcriptTurns(thread, { foldNotes: detail === 'answers' })
	const { timeline, tools } = thread
	const planTurn = useMemo(() => latestPlanTurn({ timeline, tools }), [timeline, tools])
	const suggestions = useMemo(
		() => suggestionState({ timeline, tools, running: thread.running }),
		[timeline, tools, thread.running],
	)
	// Line totals are costly to recompute for every streamed token, so they follow the receipts. The
	// handler is built anew on every render, so only whether there is one may key the totals.
	const showsChanges = Boolean(onOpenTurnChanges)
	const changes = useMemo(
		() => (showsChanges ? turnChanges({ timeline, tools }) : new Map()),
		[timeline, tools, showsChanges],
	)
	const separators = dateSeparators ? separatorTimes(groups, thread) : new Map<string, number>()
	const choiceLines = turnChoiceLines(thread, modelFacts)
	const unreadMessage = unreadIndexes(thread, unread)
	const unreadGroup =
		unreadMessage &&
		groups.find((group) =>
			group.answer.some((entry) => entry.kind === 'message' && entry.index >= unreadMessage.at),
		)
	const { held, first } = useTurnsHeldBack(ref, thread, groups, tail, unreadGroup, every)
	// The status line below is the one place the live step is said, unless a work line already says it.
	const threadCards = useContext(ThreadCardsContext) !== null
	const working = thread.running && thread.stopReason === undefined
	// The entries of the work line that names the running step, when one is drawn.
	let headerEntries: TimelineEntry[] | undefined
	for (const group of working ? groups : []) {
		// Only the group that holds the running turn is looked at: the others are many and done.
		if (group.lastTurn < thread.turn) continue
		const runs = turnRuns(group, thread, threadCards, detail === 'everything')
		headerEntries ??=
			runs.works[
				group.segments.findIndex(
					(segment, index) =>
						runs.folded[index] &&
						runs.turnOf(segment) === thread.turn &&
						runs.summarises(index) &&
						!runs.answeredAfter(index),
				)
			]?.entries
	}
	// "Stopped" is said once: where the reply's work line, or a row of it, already says so, the line
	// under the reply does not say it again. What else that line says stays.
	const under =
		notice?.startsWith('Stopped.') && saysStopped(thread, groups, threadCards, detail)
			? notice.slice('Stopped.'.length).trim() || undefined
			: notice
	const stopped = !past && renderStoppedEdit ? stoppedPrompt(thread, closedWhileRunning) : undefined
	const stoppedEdit = stopped ? renderStoppedEdit?.(stopped) : undefined
	const slow = useSlowReply(thread, !past && requestObserved)
	const [now, setNow] = useState(Date.now)
	const start = thread.turns[thread.turn]?.startedAt
	const ticking = working || sendingSince(thread) !== undefined
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new turn or a retry reads the clock at once.
	useEffect(() => {
		if (!ticking) return
		setNow(Date.now())
		const timer = window.setInterval(() => setNow(Date.now()), 1000)
		return () => window.clearInterval(timer)
	}, [ticking, start])
	// The clock is read again when running hooks are due to be named, not at its next second.
	const hooksSince = thread.stopHooks?.since
	useEffect(() => {
		if (hooksSince === undefined) return
		const wait = Math.max(0, hooksSince + STOP_HOOKS_SHOWN_MS - Date.now())
		const timer = window.setTimeout(() => setNow(Date.now()), wait)
		return () => window.clearTimeout(timer)
	}, [hooksSince])
	const promptOrdinals = new Map<ChatMessage, number>()
	if (renderPromptAction)
		for (const message of thread.messages)
			if (message.role === 'user' && !message.unsent && !message.sending)
				promptOrdinals.set(message, promptOrdinals.size)
	const resultRow = (result: ScheduleResultAnswer) => (
		<ScheduledResultRow
			key={`${result.runId}:${result.status}:${result.at}`}
			result={result}
			onOpen={onOpenScheduledRun}
		/>
	)
	// Which posted results come before each turn; what is left follows the last one. A group can
	// hold more than one turn (a wake-up joins the reply it follows), so those of a later turn go
	// inside it, before that turn's first row.
	const posted = scheduledResults ?? []
	let taken = 0
	const placed = groups.map((group) => {
		let before: readonly ScheduleResultAnswer[] = []
		const within = new Map<number, ReactNode>()
		const turnAt = (index: number) => group.segments[index]?.turn ?? group.turn
		group.segments.forEach((_, index) => {
			const turn = turnAt(index)
			if (index > 0 && turn === turnAt(index - 1)) return
			const times = group.segments
				.filter((_, other) => turnAt(other) === turn)
				.flatMap((segment) => [...segment.user, ...segment.answer])
				.flatMap((entry) => {
					const at = entry.kind === 'message' ? thread.messages[entry.index]?.time?.at : undefined
					return at === undefined ? [] : [at]
				})
			const said = times.length > 0 ? Math.min(...times) : undefined
			const started = thread.turns[turn]?.startedAt
			// A later turn has no message of the person's: its own start is when it began.
			const began = index === 0 ? (said ?? started) : (started ?? said)
			const from = taken
			while (
				began !== undefined &&
				taken < posted.length &&
				Date.parse(posted[taken]?.at ?? '') < began
			)
				taken++
			if (index === 0) before = posted.slice(from, taken)
			else if (taken > from) within.set(index, posted.slice(from, taken).map(resultRow))
		})
		return { before, within: within.size > 0 ? within : undefined }
	})
	const drawn = (
		<ThreadSuggestionsContext.Provider value={suggestions}>
			<ReplyArrivalContext.Provider value={arrived}>
				<SlowReplyContext.Provider value={slow}>
					<StoppingContext.Provider value={stopping}>
						<div
							className="normal-transcript"
							ref={ref}
							data-past={past ? '' : undefined}
							// Nothing shimmers while the person is awaited.
							data-waiting={threadPhase(thread) === 'waiting' ? '' : undefined}
						>
							{!past && thread.historyWorkPartial && (
								<p className="notice">Some saved work details are unavailable.</p>
							)}
							{groups.map((group, position) => {
								if (position < held) return null
								const live =
									thread.running &&
									thread.stopReason === undefined &&
									// A wake-up's turn is joined to the reply before it, which is then the live one.
									thread.turn === group.lastTurn
								const groupSeparators: Record<string, number> = {}
								const actions: Record<string, ReactNode> = {}
								for (const entry of group.segments.flatMap((segment) => [
									...segment.user,
									...segment.answer,
								])) {
									const at = separators.get(entryKey(entry))
									if (at !== undefined) groupSeparators[entryKey(entry)] = at
									if (renderUnsentAction && entry.kind === 'message') {
										const unsent = thread.messages[entry.index]
										if (unsent?.unsent) actions[entryKey(entry)] = renderUnsentAction(unsent)
									}
									if (renderPromptAction && entry.kind === 'message') {
										const message = thread.messages[entry.index]
										const ordinal = message && promptOrdinals.get(message)
										if (ordinal !== undefined)
											actions[entryKey(entry)] = renderPromptAction(message, ordinal)
									}
								}
								if (renderMessageAction)
									for (const entry of group.answer) {
										const message =
											entry.kind === 'message' ? thread.messages[entry.index] : undefined
										if (
											entry.kind === 'message' &&
											message?.role === 'assistant' &&
											message.text.trim() &&
											replySettled(thread, entry, message)
										)
											actions[entryKey(entry)] = renderMessageAction(
												message,
												entryKey(entry),
												replyTextOf(thread.messages, message),
											)
									}
								return (
									<Fragment key={group.turn}>
										{placed[position]?.before.map(resultRow)}
										{choiceLines.get(group.turn)?.map((line) => (
											<p key={line} className="transcript-shortened" data-turn-choice>
												{line}
											</p>
										))}
										<RenderBoundary
											title="This turn couldn’t be shown."
											resetKey={sessionId ?? undefined}
										>
											<OutOfSightContext.Provider value={position < first}>
												<TurnGroupView
													within={placed[position]?.within}
													unreadAt={group === unreadGroup ? unreadMessage : undefined}
													readSavedOutput={readSavedOutput}
													sessionId={sessionId}
													thread={thread}
													delegation={delegation}
													group={group}
													separators={groupSeparators}
													actions={actions}
													changes={changes.get(group.turn)}
													live={live}
													left={leftNote(thread, group.turn)}
													refusal={refusalNote(
														thread.turns[group.lastTurn]?.refusal
															? (thread.turns[group.lastTurn] ?? {})
															: (thread.turns[group.turn] ?? {}),
														thread.running && group.lastTurn === thread.turn,
													)}
													deferred={position < groups.length - 2}
													animate={animate}
													// Only the turn being written shows an elapsed clock; a turn started for background
													// work is drawn in the group of the reply it follows.
													now={live || (working && group.lastTurn === thread.turn) ? now : 0}
													workDisclosures={choices}
													undoKept={undoKept}
													projectRoot={projectRoot}
													onWorkDisclosureChange={stable.onWorkDisclosureChange}
													onOpenTurnChanges={
														onOpenTurnChanges ? stable.onOpenTurnChanges : undefined
													}
													onOpenChangedFile={
														onOpenChangedFile ? stable.onOpenChangedFile : undefined
													}
													onOpenPalInbox={onOpenPalInbox ? stable.onOpenPalInbox : undefined}
													onUndoTurn={onUndoTurn ? stable.onUndoTurn : undefined}
													onRedoTurn={onRedoTurn ? stable.onRedoTurn : undefined}
													onCopySummary={onCopySummary ? stable.onCopySummary : undefined}
													planTurn={planTurn}
													clockShownBelow={
														stopShownBelow && !live && group.lastTurn === thread.turn
													}
													newest={
														!past && !thread.running && !sending && position === groups.length - 1
													}
												/>
											</OutOfSightContext.Provider>
										</RenderBoundary>
									</Fragment>
								)
							})}
							{summarising && !past && !thread.running && (
								<output className="transcript-shortened" data-compaction="running">
									<span className="working-label">{COMPACTING_TEXT}</span>
								</output>
							)}
							{posted.slice(taken).map(resultRow)}
							{scheduledResultsProblem && <p className="notice">{scheduledResultsProblem}</p>}
							{!past && (
								<>
									<LiveStatus
										thread={thread}
										animate={animate}
										now={now}
										headerEntries={headerEntries}
									/>
									<FailureAnnouncement thread={thread} />
									{requestObserved && <ReplyAnnouncement thread={thread} />}
								</>
							)}
							{thread.saving && (
								<output className="notice" data-saving-notice>
									{savingNote(thread.saving)}
								</output>
							)}
							{thread.serviceAsks?.map((line) => (
								<output key={line.id} className="notice" data-service-ask-notice>
									{serviceAskText(line)}
								</output>
							))}
							{thread.contextCuts && (
								<output className="notice" data-context-cut-notice>
									{thread.contextCuts.map((line) => (
										<span className="block" key={line}>
											{line}
										</span>
									))}
								</output>
							)}
							{thread.mediaNotice && (
								<output className="notice" data-media-notice>
									{thread.mediaNotice}
								</output>
							)}
							{thread.settingsWaiting && (
								<output className="notice">
									Your changed settings apply once the background work here ends. To use them with
									your next message, stop it in Background tasks.
								</output>
							)}
							{stoppedEdit ? (
								<div className="stopped-edit">
									{under && <p className="notice">{under}</p>}
									{stoppedEdit}
								</div>
							) : (
								under && <p className="notice">{under}</p>
							)}
							{!thread.running && !sending && threadNews && threadNews.length > 0 && (
								<output className="thread-news" data-thread-news>
									{threadNews.map((news, index) => (
										// biome-ignore lint/suspicious/noArrayIndexKey: two threads may share a title; the list only grows.
										<span key={`${index}:${news.title}`} className="notice">
											{threadNewsLine(news, threadNewsNoun)}
										</span>
									))}
									<span className="notice">{THREAD_NEWS_HINT}</span>
								</output>
							)}
							{notice && closedWhileRunning && (
								<div className="stopped-continue">
									{stoppedWorkSummary(thread) && (
										<p className="notice">{stoppedWorkSummary(thread)}</p>
									)}
									{onContinueStopped && (
										<>
											<Button variant="outline" size="sm" onClick={onContinueStopped}>
												Ask Namzu to continue
											</Button>
											<p className="notice">
												This sends a new message. The stopped reply cannot be resumed.
											</p>
										</>
									)}
								</div>
							)}
						</div>
					</StoppingContext.Provider>
				</SlowReplyContext.Provider>
			</ReplyArrivalContext.Provider>
		</ThreadSuggestionsContext.Provider>
	)
	return <DisclosureContext.Provider value={disclosureStore}>{drawn}</DisclosureContext.Provider>
}
