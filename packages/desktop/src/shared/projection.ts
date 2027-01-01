import type { AcpSessionUpdate, AcpTask, ToolCallView } from '@namzu/sdk'
import { splitAttachmentWrapper, withPictureNotes } from './attachment-wrapper.js'
import {
	type ComputerAppsView,
	type ComputerBackendView,
	type ComputerFrameView,
	type ComputerStepView,
	keepFrames,
	keepSteps,
} from './computer-protocol.js'
import type { ConversationAllow } from './conversation-allows.js'
import { QUESTION_TOOL } from './conversation-status.js'
import type { TurnOutcomeSummary } from './outcome-protocol.js'
import type {
	AttachmentView,
	ChatMessage,
	DesktopEvent,
	DesktopTurnHandoff,
	DesktopTurnRetry,
	DesktopTurnUndo,
	PermissionView,
	QueuedMessageView,
	ReplyModel,
	TurnLedgerView,
} from './protocol.js'
import { type ServiceAskLine, serviceAnswered, serviceAsked } from './service-asks.js'
import type { AskedQuestion } from './tool-facts.js'
import type { TurnChoice } from './turn-choice-protocol.js'
import { type TurnFailure, readTurnFailure } from './turn-failure.js'
import { type SavingState, type TurnRefusal, foldRefusal } from './turn-notices.js'

type TranscriptTime = NonNullable<ChatMessage['time']>

export type TimelineEntry =
	| { kind: 'message'; index: number; turn: number }
	| { kind: 'tool'; id: string; turn: number }
	| { kind: 'reasoning'; id: string; turn: number }
	| ShortenedEntry
	| RewindEntry
/**
 * Where the conversation was rewound: what followed the line was taken out, and can be brought
 * back. It stays at that place, live and after reopening.
 */
export interface RewindEntry {
	kind: 'rewind'
	id: string
	turn: number
	/**
	 * `pending` while the message that rewinds is still in the box, `back` once it was sent and
	 * `forward` after an undo.
	 */
	state: 'pending' | 'back' | 'forward'
	/** Absent until the engine's log has been read back; an undo or redo names both. */
	rewindId?: string
	restoresSeq?: number
	/** When it was last rewound, undone or redone. */
	at?: number
}
/** A line across the conversation rather than something said or done in it. */
export function isDivider(entry: TimelineEntry): entry is ShortenedEntry | RewindEntry {
	return entry.kind === 'shortened' || entry.kind === 'rewind'
}
/**
 * Where the engine shortened the conversation: from this line on, the model no longer had the full
 * earlier text. It stays where it happened, live and after reopening.
 */
export interface ShortenedEntry {
	kind: 'shortened'
	id: string
	turn: number
	tokensBefore: number
	tokensAfter: number
	/** The pass failed and the conversation is as it was; it has no figures. Not kept on reopening. */
	failed?: true
}
export interface ReasoningSegment {
	text: string
	/** A thought a relaunch restored without its text: it keeps the turn's work line, and shows nothing itself. */
	kept?: true
	status: 'pending' | 'completed'
	turn: number
	messageId?: string
	blockId?: string
	startedTime?: TranscriptTime
	endedTime?: TranscriptTime
}
export interface TurnState {
	/** Host admission/settlement timestamps, unavailable for cold text history. */
	startedAt?: number
	endedAt?: number
	/** Durable journal boundaries stay distinct from the host's observed clock. */
	startedTime?: TranscriptTime
	endedTime?: TranscriptTime
	/** Durable runtime duration, distinct from Desktop host admission/settlement clocks. */
	recordedDurationMs?: number
	turnId?: string
	/** The workflow run this turn was started to report: the turn opens with that run's end line. */
	wakeRunId?: string
	/** The app started this turn itself, for background work that ended: it has no message of the person's. */
	wake?: true
	stopReason?: string
	error?: string
	/** Why the model provider stopped the turn, when the engine said; words the failure card. */
	failure?: TurnFailure
	reason?: string
	result?: string
	/** What the turn changed and what checked it, as the kernel recorded it; absent until it says. */
	outcome?: TurnOutcomeSummary
	/** Time the turn spent waiting for the person to answer, so a running clock can leave it out. */
	waitedMs?: number
	/** When the turn began waiting for an answer; present only while it waits. */
	waitingSince?: number
	/** When the last wait ended, so a step that began before it counts only from here. */
	resumedAt?: number
	/** The turn was tried again: its clock runs from the retry, not from the first message. */
	retried?: true
	/** A model declined in this turn, and what was done about it. */
	refusal?: TurnRefusal
	/** The model and effort this turn was asked with, when the engine said. */
	choice?: TurnChoice
}
/** How a background command's job ended, as the saved history tells it. */
export interface JobEnd {
	status: 'exited' | 'killed'
	exitCode?: number
	exitNote?: string
	stopReason?: 'expired' | 'too_much_output' | 'stopped'
}

/**
 * A finished edit reports a sentence for the model; the change itself is what the call carried.
 * Once the tool says it edited the file, the call's before and after are its receipt, so the
 * Changes panel and the reply's change card count it the way they count a written file.
 */
function withEditDiff(tool: ProjectedToolCall, callView?: ToolCallView): ProjectedToolCall {
	if (
		tool.status !== 'completed' ||
		tool.facts?.kind !== 'edit' ||
		tool.view.kind === 'diff' ||
		callView?.kind !== 'diff'
	)
		return tool
	const path = callView.path ?? tool.facts.path
	return { ...tool, view: { ...callView, ...(path ? { path } : {}) } }
}

export type ProjectedToolCall = Extract<AcpSessionUpdate, { kind: 'tool_call' }> & {
	outputClipped?: true
	/** First admitted call presentation, distinct from the current result view. */
	readonly callView?: ToolCallView
	/** A call a hook skipped: said by the live update's `skipped`, or by the saved history. */
	readonly historicalStatus?: 'skipped'
	/** A saved action whose view was never journaled: named from its tool, nothing to open. */
	readonly detailUnavailable?: true
	/** The person had asked to stop when this call ended badly: it was stopped while running and may have finished. */
	readonly stoppedWhileRunning?: true
	/** What a stopped call had printed last; the answer that ended it carries none of it. */
	readonly stoppedOutput?: NonNullable<
		Extract<AcpSessionUpdate, { kind: 'tool_call' }>['progress']
	>['output']
	/** A saved command's output was never kept, which is not the same as having printed nothing. */
	readonly outputNotKept?: true
	/** How this background command's job ended, for a row restored from history. */
	readonly jobEnd?: JobEnd
	readonly startedTime?: TranscriptTime
	readonly endedTime?: TranscriptTime
}
export interface ThreadState {
	revision: number
	turnLedger?: TurnLedgerView
	/** Agent-maintained planning records; completion is not a verification receipt. */
	tasks: AcpTask[]
	tasksNotice?: string
	messages: ChatMessage[]
	/** Admission order, independent of clocks and subsequent tool progress. */
	timeline: TimelineEntry[]
	turn: number
	turns: Record<number, TurnState>
	running: boolean
	/**
	 * How full the conversation is, as the engine last said. Absent until it says; a field it did not
	 * report stays absent, and the context ring draws only from what is here.
	 */
	usage?: ThreadUsage
	/**
	 * A compaction pass in flight, or one that finished without saying what it shortened; cleared by the
	 * next thing the turn does. A pass that did say leaves a line in the timeline instead.
	 */
	compaction?: { state: 'running' } | { state: 'done'; tokensBefore?: number; tokensAfter?: number }
	liveInputSupported: boolean
	/** The model the running reply was started on. */
	replyModel?: ReplyModel
	/** The engine can move a command the reply waits on to the background. */
	commandsMovable?: true
	queued: string[]
	queuedItems: QueuedMessageView[]
	/** Accepted current-turn input remains distinct from a started next-turn prompt. */
	liveInputs: {
		id: string
		prompt: string
		status: 'pending' | 'delivered' | 'unknown'
		/** Delivered only as far as a later reply shows: the engine can still say otherwise. */
		assumed?: true
		/** Keep a delayed delivery confirmation at its original submission position. */
		timelineIndex: number
		time?: TranscriptTime
	}[]
	error?: string
	retryLastTurnUnavailable?: string
	/** Tool servers the latest reply ran without. */
	missingToolServers?: string[]
	retry?: DesktopTurnRetry
	retryNotice?: string
	/** A new message may close this provider-stopped turn and go on; see `DesktopRetryStatus.closable`. */
	retryClosable?: true
	/** The repeat is a new request; one earlier request's usage stays unknown. */
	retryUnknownUsage?: number
	/** A tool paused the turn for the person (a sign-in, a check); the card offers Continue and Stop. */
	handoff?: DesktopTurnHandoff
	/** What the engine is waiting on between steps, and since when. */
	activity?: {
		phase: Extract<DesktopEvent, { kind: 'activity' }>['phase']
		at: number
		line?: string
	}
	/**
	 * The provider asked to be tried again later. Held only until the next thing happens in the
	 * turn, so a wait that is over never lingers on screen.
	 */
	providerWait?: ProviderWait
	/** Hooks that run when a reply ends are running: how many, and since when the first one is. */
	stopHooks?: { count: number; since: number }
	/**
	 * The calls auto mode's check is judging now, by call id, with the command or path each is
	 * about ('' with neither).
	 */
	reviewing?: Readonly<Record<string, string>>
	/**
	 * Pictures of the person's own that one request left out only to fit its size, in plain words.
	 * Stays until the next message is sent.
	 */
	mediaNotice?: string
	/**
	 * Instructions or memory that were only partly read, one line for each, said once when the
	 * conversation starts. Stays until the next message is sent.
	 */
	contextCuts?: string[]
	/** What connected services asked since the last message. */
	serviceAsks?: ServiceAskLine[]
	/** Set while the conversation is not reaching the disk, and after, until the next message. */
	saving?: SavingState
	/**
	 * The first turn whose words may not all be on disk: what is drawn here is then the only copy.
	 * A later message clears the notice, never this.
	 */
	unsavedSince?: number
	/** How many parts of this conversation the disk never got. */
	lostParts?: number
	/** A changed setting is waiting for this conversation's background work; cleared by the next message. */
	settingsWaiting?: true
	/** Per journal turn id; only ever written from the CLI's undo-status. */
	undo?: Record<string, DesktopTurnUndo>
	tools: Record<string, ProjectedToolCall>
	/**
	 * What a question call asked, by the call's key. A reply stopped while the card was open leaves no
	 * answer on the call, and its row still says what was asked.
	 */
	asked?: Record<string, AskedQuestion[]>
	activeToolIds: string[]
	permissions: PermissionView[]
	/**
	 * Requests already answered or withdrawn, newest last and short. A card whose settlement was
	 * seen before the card itself is never drawn afterwards.
	 */
	settledPermissions?: string[]
	/** A turn's outcome notice that came before the turn was known; placed when the turn shows up. */
	unplacedOutcomes?: Record<string, TurnOutcomeSummary>
	/** A turn's model and effort told before the turn was known; placed with the outcomes. */
	unplacedChoices?: Record<string, TurnChoice>
	/** What the person's last message before the loaded history was asked with. */
	choiceBefore?: TurnChoice
	/**
	 * Versioned events that arrived ahead of one this thread has not seen yet. They wait here, in
	 * order, until the missing one comes or a snapshot read passes it; see `applyOrdered`.
	 */
	held?: DesktopEvent[]
	/**
	 * The highest revision that was not kept because `held` was full. The thread is behind main until
	 * a snapshot or an applied event reaches that number, whatever `held` holds in the meantime.
	 */
	overflowUpTo?: number
	/** What the model saw after its newest computer actions (small, the newest few), by call. */
	computerFrames?: ComputerFrameView[]
	computerBackend?: ComputerBackendView
	/** What the agent did on the screen in this conversation, newest last. */
	computerSteps?: ComputerStepView[]
	/** The applications this conversation has allowed and the ones it has used. */
	computerApps?: ComputerAppsView
	/** What the person chose not to be asked about again in this conversation. */
	conversationAllows?: ConversationAllow[]
	/** Calls that were still waiting for an answer when the turn ended: they never ran. */
	unanswered?: { turn: number; calls: { id: string; name: string }[] }
	reasoning: Record<string, ReasoningSegment>
	activeReasoningId?: string
	/** The newest thought from before the model request under way: a failed attempt leaves it. */
	priorThoughtId?: string
	responding: boolean
	partial?: boolean
	/** How many saved messages stand before the ones held; absent when the engine does not say. */
	historyStart?: number
	/** Some saved action details were absent or exceeded their display bounds. */
	historyWorkPartial?: boolean
	stopReason?: string
	reason?: string
	result?: string
}
export interface ThreadUsage {
	contextTokens?: number
	contextWindowTokens?: number
	measuredBy?: 'provider' | 'estimate'
	/** A shortening rewrote the history after this count, so the figure is older than the history. */
	sizeOutOfDate?: boolean
	/** Cost so far in US dollars, only when every token was priced. */
	cost?: number
	costDescription?: string
}
export interface ProviderWait {
	/** When the host saw the failed attempt; the wait ends `delayMs` after it. */
	at: number
	delayMs: number
	/** The attempt that just failed, 1-based. */
	attempt: number
	maxRetries: number
	/** The provider is rate limiting (HTTP 429) rather than failing. */
	throttled: boolean
	/** The request cannot leave this computer: it waits for the network, its tries not counted. */
	waiting?: 'connection'
}
export const emptyThread = (): ThreadState => ({
	revision: 0,
	tasks: [],
	messages: [],
	timeline: [],
	turn: 0,
	turns: {},
	running: false,
	liveInputSupported: false,
	queued: [],
	queuedItems: [],
	liveInputs: [],
	tools: {},
	activeToolIds: [],
	permissions: [],
	reasoning: {},
	responding: false,
})
/**
 * A saved reply of several public parts reads as it did live: each part a row of its own, where the
 * reply stands. Applied last, since the history's work is placed by the rows as they were sent.
 */
export function withTextParts(thread: ThreadState): ThreadState {
	if (!thread.messages.some((message) => message.textParts)) return thread
	const messages: ChatMessage[] = []
	const rows = thread.messages.map((message) => {
		const { textParts, ...whole } = message
		const from = messages.length
		const parts =
			message.role === 'assistant' &&
			Array.isArray(textParts) &&
			textParts.every((part) => typeof part?.id === 'string' && typeof part.text === 'string')
				? textParts
				: []
		if (!parts.length) messages.push(whole)
		for (const [index, part] of parts.entries()) {
			const { phase: _phase, citations, cutOff, ...shared } = whole
			messages.push({
				...shared,
				// The cut is at the end of the reply, so only its last part says so.
				...(cutOff && index === parts.length - 1 ? { cutOff } : {}),
				text: part.text,
				textPartId: part.id,
				...(part.phase === 'commentary' || part.phase === 'final_answer'
					? { phase: part.phase }
					: {}),
				// The sources belong to the last part, as they do live.
				...(citations && index === parts.length - 1 ? { citations } : {}),
			})
		}
		return Array.from({ length: messages.length - from }, (_, offset) => from + offset)
	})
	const timeline: TimelineEntry[] = []
	// A final part whose message also searched stands after the search, as it did live: the steps
	// recorded with the turn's last message are ones it ran while it was being written.
	let held: TimelineEntry[] = []
	let heldTurn = 0
	const release = () => {
		timeline.push(...held)
		held = []
	}
	for (const [at, entry] of thread.timeline.entries()) {
		if (held.length && (entry.turn !== heldTurn || isDivider(entry))) release()
		if (entry.kind !== 'message') {
			timeline.push(entry)
			continue
		}
		const spread = (rows[entry.index] ?? []).map((index) => ({
			...entry,
			index,
		}))
		const later = thread.timeline.slice(at + 1).filter((other) => other.turn === entry.turn)
		// A reply that ended on commentary alone is its own answer, as it is read live.
		if (
			spread.length > 1 &&
			spread.every((part) => messages[part.index]?.phase === 'commentary') &&
			!later.some((other) => other.kind === 'message' || other.kind === 'tool')
		)
			for (const part of spread) {
				const { phase: _phase, ...answer } = messages[part.index] as ChatMessage
				messages[part.index] = answer
			}
		const final = spread.filter((part) => messages[part.index]?.phase === 'final_answer')
		const late =
			final.length > 0 &&
			spread.some((part) => messages[part.index]?.phase === 'commentary') &&
			!later.some((other) => other.kind === 'message')
		if (!late) {
			timeline.push(...spread)
			continue
		}
		timeline.push(...spread.filter((part) => !final.includes(part)))
		held = final
		heldTurn = entry.turn
	}
	release()
	return { ...thread, messages, timeline }
}
/**
 * A held message with its whole saved text in place of the start of it. Chips it already has stay,
 * since they know their pictures.
 */
export function withWholeText(
	message: ChatMessage,
	whole: { text: string; attachments?: AttachmentView[] },
): ChatMessage {
	const { clipped: _clipped, ...held } = message
	return {
		...held,
		text: whole.text,
		...(whole.attachments
			? {
					attachments: held.attachments?.length
						? withPictureNotes(held.attachments, whole.attachments)
						: whole.attachments,
				}
			: {}),
	}
}
/** Durable text history provides no reasoning, tool receipts or host duration. */
export function restoreMessages(thread: ThreadState, input: ChatMessage[]): ThreadState {
	return withTextParts(restoreRows(thread, input))
}
/** `restoreMessages` with one message for each row sent, for a caller that places work by row. */
export function restoreRows(thread: ThreadState, input: ChatMessage[]): ThreadState {
	// A user message carries the model-facing attachment wrapper; show chips, not file text.
	const messages = input.map((message, index): ChatMessage => {
		if (message.role !== 'user' || message.attachments?.length) return message
		const split = splitAttachmentWrapper(message.text, `history-${index}`)
		if (!split.attachments.length) return message
		// The engine lists the message's pictures in the order the text names them. Only when the
		// two agree is each chip tied to its picture; otherwise the chips are name-only.
		const pictures = split.attachments.filter((file) => file.kind === 'image')
		const refs = message.attachmentRefs
		// A cut row names only its first pictures; the rest are listed by the engine alone.
		const tied =
			message.messageId !== undefined &&
			refs !== undefined &&
			(refs.length === pictures.length || (message.clipped && refs.length > pictures.length)) &&
			pictures.length > 0
		let next = 0
		const attachments = tied
			? split.attachments.map((file): AttachmentView => {
					const ref = file.kind === 'image' ? refs[next++] : undefined
					return ref
						? {
								...file,
								size: ref.bytes,
								mediaType: ref.mediaType,
								source: { messageId: message.messageId as string, index: ref.index },
							}
						: file
				})
			: split.attachments
		for (const ref of tied ? refs.slice(next) : [])
			attachments.push({
				id: `history-${index}-${ref.index}`,
				name: 'image',
				kind: 'image',
				size: ref.bytes,
				mediaType: ref.mediaType,
				source: { messageId: message.messageId as string, index: ref.index },
			})
		return { ...message, text: split.text, attachments }
	})
	let turn = 0
	const timeline = messages.map((message, index): TimelineEntry => {
		if (message.role === 'user') turn += 1
		return { kind: 'message', index, turn }
	})
	return {
		...thread,
		messages,
		liveInputs: [],
		timeline,
		turn,
		liveInputSupported: false,
		turns: {},
		tools: {},
		asked: undefined,
		activity: undefined,
		activeToolIds: [],
		reasoning: {},
		activeReasoningId: undefined,
		responding: false,
		error: undefined,
		retryLastTurnUnavailable: undefined,
		stopReason: undefined,
		reason: undefined,
		result: undefined,
		retry: undefined,
		retryNotice: undefined,
		retryClosable: undefined,
		retryUnknownUsage: undefined,
		handoff: undefined,
		undo: undefined,
		historyWorkPartial: undefined,
	}
}
/** Explicit waiting and real tools take precedence over model streaming. */
/**
 * A question that belongs to no reply, a thread's or one about what the person asked for
 * themselves: the end of a reply neither closes it nor answers it.
 */
export function outlivesTurn(request: PermissionView): boolean {
	return request.asker?.detached === true || request.outsideTurn === true
}
export function threadPhase(
	thread: ThreadState,
): 'idle' | 'waiting' | 'tools' | 'thinking' | 'responding' | 'working' {
	if (!thread.running || thread.stopReason !== undefined) return 'idle'
	if (thread.permissions.some((request) => !outlivesTurn(request))) return 'waiting'
	if (thread.activeToolIds.some((id) => thread.tools[id]?.status === 'pending')) return 'tools'
	const reasoning = thread.activeReasoningId
		? thread.reasoning[thread.activeReasoningId]
		: undefined
	if (reasoning?.turn === thread.turn && reasoning.status === 'pending') return 'thinking'
	return thread.responding ? 'responding' : 'working'
}
function timestamp(at: number | undefined): number | undefined {
	return at !== undefined && Number.isFinite(at) && at >= 0 ? at : undefined
}
function observedTime(at: number | undefined): TranscriptTime | undefined {
	const valid = timestamp(at)
	return valid === undefined ? undefined : { at: valid, source: 'host' }
}
function updateTurn(thread: ThreadState, update: AcpSessionUpdate): number {
	if (!('turnId' in update) || !update.turnId) return thread.turn
	for (const [turn, state] of Object.entries(thread.turns))
		if (state.turnId === update.turnId) return Number(turn)
	return thread.turn
}
function messageIndices(thread: ThreadState, turn: number, messageId?: string): number[] {
	return thread.timeline.flatMap((entry) =>
		entry.kind === 'message' &&
		entry.turn === turn &&
		thread.messages[entry.index]?.role === 'assistant' &&
		(messageId === undefined || thread.messages[entry.index]?.messageId === messageId)
			? [entry.index]
			: [],
	)
}
/**
 * The thread without turns `from` up to, not including, `to`; later turns take their numbers, as a
 * reload numbers them. A line for a shortening stays with the turn before.
 */
function removeTurns(thread: ThreadState, from: number, to: number): ThreadState {
	const inside = (turn: number) => turn >= from && turn < to
	const renumbered = (turn: number) => (turn >= to ? turn - (to - from) : turn)
	// A shortening happened whatever became of the message: its line stays with the turn before.
	// A shortening happened whatever becomes of the turn; a failed one changed nothing and goes.
	// A rewind's line standing before everything taken out is about what came before it.
	const first = thread.timeline.findIndex((entry) => inside(entry.turn) && !isDivider(entry))
	const before = new Set<TimelineEntry>(first < 0 ? [] : thread.timeline.slice(0, first))
	const stays = (entry: TimelineEntry) =>
		!inside(entry.turn) ||
		(entry.kind === 'shortened' && !entry.failed) ||
		(entry.kind === 'rewind' && before.has(entry))
	const dropped = thread.timeline.filter((entry) => !stays(entry))
	const droppedMessages = new Set(
		dropped.flatMap((entry) => (entry.kind === 'message' ? [entry.index] : [])),
	)
	const droppedIds = new Set(
		dropped.flatMap((entry) => (entry.kind === 'message' ? [] : [entry.id])),
	)
	const messages = thread.messages.filter((_, index) => !droppedMessages.has(index))
	const moved = (index: number) => {
		let before = 0
		for (const gone of droppedMessages) if (gone < index) before++
		return index - before
	}
	const timeline = thread.timeline.filter(stays).map((entry): TimelineEntry => {
		const turn = inside(entry.turn) ? from - 1 : renumbered(entry.turn)
		return entry.kind === 'message'
			? { ...entry, turn, index: moved(entry.index) }
			: { ...entry, turn }
	})
	const turns: ThreadState['turns'] = {}
	for (const [key, value] of Object.entries(thread.turns))
		if (!inside(Number(key))) turns[renumbered(Number(key))] = value
	const tools = Object.fromEntries(
		Object.entries(thread.tools).filter(([id]) => !droppedIds.has(id)),
	)
	const reasoning = Object.fromEntries(
		Object.entries(thread.reasoning).filter(([id]) => !droppedIds.has(id)),
	)
	const { unanswered } = thread
	return {
		...thread,
		messages,
		timeline,
		turns,
		turn: inside(thread.turn) ? from - 1 : renumbered(thread.turn),
		tools,
		reasoning,
		activeToolIds: thread.activeToolIds.filter((id) => !droppedIds.has(id)),
		activeReasoningId:
			thread.activeReasoningId && droppedIds.has(thread.activeReasoningId)
				? undefined
				: thread.activeReasoningId,
		unanswered:
			unanswered === undefined || inside(unanswered.turn)
				? undefined
				: { ...unanswered, turn: renumbered(unanswered.turn) },
		liveInputs: thread.liveInputs.map((input) => ({
			...input,
			timelineIndex:
				input.timelineIndex -
				thread.timeline.slice(0, input.timelineIndex).filter((entry) => !stays(entry)).length,
		})),
	}
}
/**
 * A turn whose message went back to the message box is no longer a sent message: nothing of it
 * stays, as in the history a reload reads, where the runtime leaves a withdrawn turn out.
 */
/**
 * Whether the reply to the person's one message has shown nothing yet: no words and no action, with
 * nothing added to it or waiting behind it. Thinking counts as nothing.
 */
export function replyUnbegun(thread: ThreadState): boolean {
	if (thread.permissions.length || thread.liveInputs.length || thread.queuedItems.length)
		return false
	let asked = 0
	for (const entry of thread.timeline) {
		if (entry.turn !== thread.turn || entry.kind === 'reasoning') continue
		// A summary that failed says nothing of the reply, and a rewind's line stands before it.
		if (entry.kind === 'rewind' || (entry.kind === 'shortened' && entry.failed)) continue
		if (entry.kind !== 'message') return false
		const message = thread.messages[entry.index]
		if (message?.role === 'user') asked += 1
		else if (message?.text.trim()) return false
	}
	return asked === 1
}

function withdrawTurn(thread: ThreadState, turn: number): ThreadState {
	return {
		...removeTurns(thread, turn, turn + 1),
		permissions: thread.permissions.filter(outlivesTurn),
		liveInputs: [],
		error: undefined,
		stopReason: undefined,
		reason: undefined,
		result: undefined,
		retry: undefined,
		retryNotice: undefined,
		retryClosable: undefined,
		retryUnknownUsage: undefined,
		handoff: undefined,
		running: false,
	}
}
/**
 * A new message took the place of an earlier one: that exchange and what followed it leave the
 * transcript. A rewind draws its line where they stood, and may go back past everything held.
 */
export function replaceExchange(
	thread: ThreadState,
	messageId: string,
	byMessageId: string,
	{ rewound = false }: { rewound?: boolean } = {},
): ThreadState {
	const to = turnOfMessage(thread, byMessageId)
	// A message on an earlier page is not held here: everything held came after it.
	const from =
		turnOfMessage(thread, messageId) ??
		(rewound ? Math.min(...thread.timeline.map((entry) => entry.turn)) : undefined)
	if (from === undefined || to === undefined || to < from || (!rewound && to === from))
		return thread
	const replaced = to === from ? thread : removeTurns(thread, from, to)
	return rewound ? drawRewind(replaced, byMessageId) : replaced
}
/** The conversation as it stood before a message: that message and what followed are left out. */
export function beforeMessage(thread: ThreadState, messageId: string): ThreadState {
	const from = turnOfMessage(thread, messageId)
	return from === undefined ? thread : removeTurns(thread, from, Number.POSITIVE_INFINITY)
}
/**
 * What is drawn while a message rewound to waits to be sent: the conversation as it will stand,
 * and the line that says so. A message on an earlier page takes everything held with it.
 */
export function awaitingRewind(
	thread: ThreadState,
	messageId: string,
	earlier: boolean,
): ThreadState {
	const from =
		turnOfMessage(thread, messageId) ??
		(earlier ? Math.min(...thread.timeline.map((entry) => entry.turn)) : undefined)
	if (from === undefined || (!earlier && !Number.isFinite(from))) return thread
	const cut = Number.isFinite(from) ? removeTurns(thread, from, Number.POSITIVE_INFINITY) : thread
	const line: RewindEntry = {
		kind: 'rewind',
		id: 'rewound:pending',
		turn: cut.timeline.at(-1)?.turn ?? cut.turn,
		state: 'pending',
	}
	// What was said of the replies left out goes with them.
	return {
		...cut,
		timeline: [...cut.timeline, line],
		error: undefined,
		reason: undefined,
		stopReason: undefined,
		retry: undefined,
		retryNotice: undefined,
		serviceAsks: undefined,
	}
}
function turnOfMessage(thread: ThreadState, messageId: string): number | undefined {
	const index = thread.messages.findIndex((message) => message.messageId === messageId)
	return thread.timeline.find((entry) => entry.kind === 'message' && entry.index === index)?.turn
}
/** The line of a rewind just sent, before the message that made it. */
function drawRewind(thread: ThreadState, messageId: string): ThreadState {
	const index = thread.messages.findIndex((message) => message.messageId === messageId)
	const at = thread.timeline.findIndex((entry) => entry.kind === 'message' && entry.index === index)
	const following = thread.timeline[at]
	if (!following) return thread
	const line: RewindEntry = {
		kind: 'rewind',
		id: `rewound:${messageId}`,
		turn: thread.timeline[at - 1]?.turn ?? following.turn,
		state: 'back',
	}
	return {
		...thread,
		timeline: [...thread.timeline.slice(0, at), line, ...thread.timeline.slice(at)],
		liveInputs: thread.liveInputs.map((input) =>
			input.timelineIndex >= at ? { ...input, timelineIndex: input.timelineIndex + 1 } : input,
		),
	}
}
/**
 * Puts a steer's own bubble into the transcript at `insertion` and marks it delivered.
 * Shared by the engine's delivery receipt and by the proof that a later reply gives.
 */
function placeDeliveredInput(
	thread: ThreadState,
	inputId: string,
	insertion: number,
	/** A later reply is the only sign so far; the engine has not said it was read. */
	assumed = false,
): ThreadState {
	const input = thread.liveInputs.find((item) => item.id === inputId)
	if (!input) return thread
	const at = Math.min(insertion, thread.timeline.length)
	const placed: ThreadState = {
		...thread,
		messages: [
			...thread.messages,
			{
				role: 'user',
				text: input.prompt,
				messageId: `live:${input.id}`,
				...(input.time ? { time: input.time } : {}),
			},
		],
		timeline: [
			...thread.timeline.slice(0, at),
			{ kind: 'message', index: thread.messages.length, turn: thread.turn },
			...thread.timeline.slice(at),
		],
		liveInputs: thread.liveInputs.map((item) =>
			item.id === inputId
				? {
						...item,
						status: 'delivered' as const,
						timelineIndex: at,
						...(assumed ? { assumed: true as const } : {}),
					}
				: item.id !== inputId && item.timelineIndex >= at
					? { ...item, timelineIndex: item.timelineIndex + 1 }
					: item,
		),
	}
	// The same message, stopped earlier before it reached the engine, is no longer unsent.
	return removeMessages(
		placed,
		placed.messages.flatMap((message, index) =>
			message.unsent && message.messageId === `live:${input.id}` ? [index] : [],
		),
	)
}
/** True when a steer sent after the last timeline entry is still waiting for its receipt. */
function hasUnplacedSteer(thread: ThreadState): boolean {
	return thread.liveInputs.some(
		(item) => item.status === 'pending' && item.timelineIndex >= thread.timeline.length,
	)
}
function appendMessage(base: ThreadState, turn: number, message: ChatMessage): ThreadState {
	// A new assistant message that starts after a steer was sent proves the engine took the steer
	// in first (it reads input before each model call). Place the bubble now, directly above this
	// message, rather than waiting for a receipt that may arrive after the reply and tools.
	let thread = base
	if (message.role === 'assistant') {
		// Only an input the engine acknowledged ('pending'). 'unknown' may be a send that failed;
		// it must never turn into a delivered message on the strength of a later reply.
		for (const item of base.liveInputs.filter((input) => input.status === 'pending')) {
			thread = placeDeliveredInput(thread, item.id, thread.timeline.length, true)
		}
	}
	return {
		...thread,
		messages: [...thread.messages, message],
		timeline: [...thread.timeline, { kind: 'message', index: thread.messages.length, turn }],
	}
}
/**
 * Drops the unsent copies of this text or this message; what the engine never received is not
 * history.
 */
export function withoutUnsent(
	thread: ThreadState,
	text: string | undefined,
	messageId?: string,
): ThreadState {
	const removed = thread.messages.flatMap((message, index) =>
		message.unsent &&
		message.role === 'user' &&
		(message.text === text || (messageId !== undefined && message.messageId === messageId))
			? [index]
			: [],
	)
	return removeMessages(thread, removed)
}
function replaceMessage(thread: ThreadState, index: number, message: ChatMessage): ThreadState {
	const messages = [...thread.messages]
	messages[index] = {
		...message,
		...(thread.messages[index]?.time ? { time: thread.messages[index].time } : {}),
	}
	return { ...thread, messages }
}
/** Remove superseded public rows and remap indexes without moving other activity. */
function removeMessages(thread: ThreadState, removed: number[]): ThreadState {
	if (!removed.length) return thread
	const remove = new Set(removed)
	const indices = new Map<number, number>()
	const messages = thread.messages.filter((_message, index) => {
		if (remove.has(index)) return false
		indices.set(index, indices.size)
		return true
	})
	const timeline = thread.timeline.flatMap((entry): TimelineEntry[] => {
		if (entry.kind !== 'message') return [entry]
		const index = indices.get(entry.index)
		return index === undefined ? [] : [{ ...entry, index }]
	})
	return { ...thread, messages, timeline }
}
function completedMessage(
	thread: ThreadState,
	turn: number,
	update: Extract<AcpSessionUpdate, { kind: 'agent_message' }>,
	time?: TranscriptTime,
): ThreadState {
	const last = thread.timeline.at(-1)
	const indices = update.messageId
		? messageIndices(thread, turn, update.messageId)
		: last?.kind === 'message' &&
				last.turn === turn &&
				thread.messages[last.index]?.role === 'assistant' &&
				!hasUnplacedSteer(thread)
			? [last.index]
			: []
	if (update.textParts?.length) {
		const ids = new Set(update.textParts.map((part) => part.id))
		const superseded = indices.filter((index) => !ids.has(thread.messages[index]?.textPartId ?? ''))
		const retained = new Set<number>()
		let next = thread
		for (const part of update.textParts) {
			// A provider can expose part identities only in its settled message.
			// Reuse the aggregate's admitted position rather than moving it past tools.
			const index =
				indices.find((index) => thread.messages[index]?.textPartId === part.id) ??
				superseded.shift()
			if (index !== undefined) retained.add(index)
			const message: ChatMessage = {
				role: 'assistant',
				text: part.text,
				...(time ? { time } : {}),
				...(update.messageId ? { messageId: update.messageId } : {}),
				textPartId: part.id,
				...(part.phase ? { phase: part.phase } : {}),
				status: 'completed',
				stopReason: update.stopReason,
				// The sources belong to the answer: the last part, which is the one a reader takes as final.
				...(update.citations?.length && part === update.textParts.at(-1)
					? { citations: update.citations }
					: {}),
			}
			next =
				index === undefined
					? appendMessage(next, turn, message)
					: replaceMessage(next, index, message)
		}
		return removeMessages(
			next,
			indices.filter((index) => !retained.has(index)),
		)
	}
	if (update.content === undefined) {
		let next = thread
		for (const index of indices) {
			const message = thread.messages[index]
			if (message)
				next = replaceMessage(next, index, {
					...message,
					status: 'completed',
					stopReason: update.stopReason,
					...(update.citations?.length ? { citations: update.citations } : {}),
				})
		}
		return next
	}
	const index = indices.at(-1)
	const message: ChatMessage = {
		...(index === undefined ? {} : thread.messages[index]),
		role: 'assistant',
		text: update.content ?? '',
		...(time ? { time } : {}),
		...(update.messageId ? { messageId: update.messageId } : {}),
		status: 'completed',
		stopReason: update.stopReason,
		...(update.citations?.length ? { citations: update.citations } : {}),
	}
	if (index === undefined) return message.text ? appendMessage(thread, turn, message) : thread
	return removeMessages(
		replaceMessage(thread, index, message),
		indices.filter((entry) => entry !== index),
	)
}
/**
 * The request is being made again. Thinking the failed attempt left after the turn's last reply,
 * call or earlier request belongs to nothing that will be kept; a reply that was cut in the
 * middle stays, marked. `resumed` says the turn had paused: a step's own retry follows a reply the
 * model itself ended as refused, never a cut one.
 */
function abandonedAttempt(thread: ThreadState, resumed: boolean): ThreadState {
	const dropped = new Set<string>()
	let cut: number | undefined
	for (let at = thread.timeline.length - 1; at >= 0; at--) {
		const entry = thread.timeline[at]
		if (!entry || entry.turn !== thread.turn) break
		if (entry.kind === 'reasoning') {
			if (entry.id === thread.priorThoughtId) break
			dropped.add(entry.id)
		} else if (entry.kind === 'message') {
			const message = thread.messages[entry.index]
			if (resumed && message?.role === 'assistant' && message.stopReason === 'refusal')
				cut = entry.index
			break
		}
		// A search the service ran inside the same request does not part the reply from its end.
		else if (entry.kind === 'tool' && !(resumed && entry.id.startsWith('provider-hosted-'))) break
	}
	const message = cut === undefined ? undefined : thread.messages[cut]
	if (!dropped.size && !message) return thread
	const reasoning = { ...thread.reasoning }
	for (const id of dropped) delete reasoning[id]
	const next: ThreadState = {
		...thread,
		reasoning,
		timeline: thread.timeline.filter(
			(entry) => entry.kind !== 'reasoning' || !dropped.has(entry.id),
		),
		...(thread.activeReasoningId && dropped.has(thread.activeReasoningId)
			? { activeReasoningId: undefined }
			: {}),
	}
	return cut === undefined || !message
		? next
		: replaceMessage(next, cut, { ...message, cutOff: true })
}
function markCutReply(thread: ThreadState, turn: number): ThreadState {
	for (let at = thread.timeline.length - 1; at >= 0; at--) {
		const entry = thread.timeline[at]
		if (entry?.turn !== turn || entry.kind !== 'message') continue
		const message = thread.messages[entry.index]
		return message?.role === 'assistant' && message.stopReason === 'refusal'
			? replaceMessage(thread, entry.index, { ...message, cutOff: true })
			: thread
	}
	return thread
}
function settledAnswer(
	thread: ThreadState,
	turn: number,
	result: string,
	messageId?: string,
	time?: TranscriptTime,
): ThreadState {
	const indices = messageIndices(thread, turn, messageId)
	const explicit = indices.filter((index) => thread.messages[index]?.phase === 'final_answer')
	const fallback = indices
		.filter((index) => {
			const message = thread.messages[index]
			return message?.phase !== 'commentary' && message?.stopReason !== 'tool_use'
		})
		.at(-1)
	const selected = explicit.length ? explicit : fallback === undefined ? [] : [fallback]
	// The result is the message's parts as they stand: nothing is said a second time.
	if (
		messageId !== undefined &&
		indices.map((index) => thread.messages[index]?.text).join('\n\n') === result
	) {
		// All commentary and no final part: those words are the answer, and are read as one.
		if (selected.length || !result) return thread
		const messages = [...thread.messages]
		for (const index of indices) {
			const message = messages[index]
			if (!message || message.stopReason === 'tool_use') continue
			const { phase: _phase, ...answer } = message
			messages[index] = answer
		}
		return { ...thread, messages }
	}
	if (!selected.length)
		return result
			? appendMessage(thread, turn, {
					role: 'assistant',
					text: result,
					...(time ? { time } : {}),
					status: 'completed',
					...(messageId ? { messageId } : {}),
				})
			: thread
	if (selected.map((index) => thread.messages[index]?.text).join('\n\n') === result) return thread
	if (!result)
		return removeMessages(
			thread,
			selected.filter((index) => thread.messages[index]?.stopReason !== 'cancelled'),
		)
	const first = selected[0]
	if (first === undefined || !thread.messages[first]) return thread
	return removeMessages(
		replaceMessage(thread, first, {
			...thread.messages[first],
			text: result,
			status: 'completed',
		}),
		selected.slice(1),
	)
}
/** The engine's suggestion of a faster model for screen steps, asked after the turn that used them. */
export const FAST_MODEL_CARD_ID = 'computer-use-fast-model'

/** The questions of a card the model itself asked, kept so the answered call still says what was asked. */
function askedBy(thread: ThreadState, request: PermissionView): Partial<ThreadState> {
	const items = request.question?.questions
	// The cards that only borrow the question channel are not questions the model asked.
	if (!items?.length || request.planApproval || request.skillSave || request.scheduleReview)
		return {}
	if (request.calls[0]?.name !== QUESTION_TOOL || isHostCard(request)) return {}
	// A thread's question is no call of this chat: kept here, it could answer for one that shares its id.
	if (outlivesTurn(request)) return {}
	// A question's id is its call's id, with its place after `#` when the call asked several.
	const call = items[0]?.id.split('#')[0]
	if (!call) return {}
	return {
		asked: {
			...thread.asked,
			[`${thread.turn}:${call}`]: items.map(({ question, header }) => ({
				question,
				...(header ? { header } : {}),
			})),
		},
	}
}
/** A question of the engine's own, which belongs to no running turn: a project's tool server waiting
 * for approval, or the faster-model suggestion. */
export function isHostCard(request: {
	question?: { questions: readonly { id: string }[] }
}): boolean {
	const id = request.question?.questions[0]?.id
	return id === 'project-mcp-approval' || id === FAST_MODEL_CARD_ID
}

export function applyEvent(previous: ThreadState, event: DesktopEvent): ThreadState {
	if (event.kind === 'usage' || event.kind === 'outcome' || event.kind === 'turn-choice') {
		// These notices are stamped like every other event: one seen twice (a buffered copy replayed
		// over a snapshot that already holds it) is dropped, and one that is new advances the count.
		if (event.revision !== undefined && event.revision <= previous.revision) return previous
		const next =
			event.kind === 'usage'
				? applyUsage(previous, event)
				: event.kind === 'outcome'
					? applyOutcome(previous, event)
					: applyTurnChoice(previous, event)
		return event.revision === undefined ? next : { ...next, revision: event.revision }
	}
	const core = applyEventCore(previous, event)
	const settled =
		event.kind === 'prompt' &&
		(core.mediaNotice ||
			core.settingsWaiting ||
			core.saving ||
			core.contextCuts ||
			core.serviceAsks)
			? {
					...core,
					mediaNotice: undefined,
					settingsWaiting: undefined,
					saving: undefined,
					contextCuts: undefined,
					serviceAsks: undefined,
				}
			: core
	// A check still open when its turn is over will not be heard of again.
	const checked =
		settled.reviewing &&
		(event.kind === 'prompt' ||
			(event.kind === 'state' && !event.running) ||
			(event.kind === 'update' && event.update.kind === 'turn_ended'))
			? { ...settled, reviewing: undefined }
			: settled
	// The hooks' words go with the turn, and when the model writes again: an end that was never
	// told cannot leave them on the line.
	const next =
		checked.stopHooks && endsStopHooks(event) ? { ...checked, stopHooks: undefined } : checked
	if (!next.compaction) return next
	// Compaction runs inside a turn: it ends with the turn, and a finished note lasts until the turn goes on.
	if (event.kind === 'state' && !event.running) return { ...next, compaction: undefined }
	if (event.kind === 'prompt') return { ...next, compaction: undefined }
	if ((event.kind === 'update' || event.kind === 'activity') && next.compaction.state === 'done')
		return { ...next, compaction: undefined }
	return next
}
/** Whether this is where a turn ends, or where the model is at work again. */
function endsStopHooks(event: DesktopEvent): boolean {
	if (event.kind === 'prompt') return true
	if (event.kind === 'state') return !event.running
	if (event.kind === 'activity') return event.phase === 'model'
	if (event.kind !== 'update') return false
	const { kind } = event.update
	return (
		kind === 'agent_message_chunk' ||
		kind === 'agent_thought_chunk' ||
		kind === 'agent_thought' ||
		kind === 'tool_call' ||
		kind === 'turn_ended'
	)
}
/**
 * The turn the notice names. A notice for a turn this thread does not know (late, replayed after
 * a reconnect, or from another window) is dropped rather than put on whichever turn is current;
 * a restored conversation brings the outcome back from its history.
 */
const MAX_UNPLACED_OUTCOMES = 8
const MAX_SETTLED_PERMISSIONS = 32
function applyOutcome(
	thread: ThreadState,
	event: Extract<DesktopEvent, { kind: 'outcome' }>,
): ThreadState {
	const named = Object.entries(thread.turns).find(([, state]) => state.turnId === event.turnId)
	const outcome: TurnOutcomeSummary = {
		verdict: event.verdict,
		...(event.line ? { line: event.line } : {}),
		changed: event.changed,
	}
	if (!named) {
		// The notice can pass the turn's own updates on the way here: keep it until the turn is named.
		const kept = Object.entries({ ...thread.unplacedOutcomes, [event.turnId]: outcome })
		return { ...thread, unplacedOutcomes: Object.fromEntries(kept.slice(-MAX_UNPLACED_OUTCOMES)) }
	}
	const turn = Number(named[0])
	return {
		...thread,
		turns: {
			...thread.turns,
			[turn]: { ...thread.turns[turn], turnId: event.turnId, outcome },
		},
	}
}
/** Puts a turn's model and effort on the turn it names, as `applyOutcome` does with an outcome. */
function applyTurnChoice(
	thread: ThreadState,
	event: Extract<DesktopEvent, { kind: 'turn-choice' }>,
): ThreadState {
	const named = Object.entries(thread.turns).find(([, state]) => state.turnId === event.turnId)
	const choice: TurnChoice = {
		model: event.model,
		...(event.effort ? { effort: event.effort } : {}),
	}
	if (!named) {
		const kept = Object.entries({ ...thread.unplacedChoices, [event.turnId]: choice })
		return { ...thread, unplacedChoices: Object.fromEntries(kept.slice(-MAX_UNPLACED_OUTCOMES)) }
	}
	const turn = Number(named[0])
	return {
		...thread,
		turns: { ...thread.turns, [turn]: { ...thread.turns[turn], turnId: event.turnId, choice } },
	}
}
function applyUsage(
	thread: ThreadState,
	event: Extract<DesktopEvent, { kind: 'usage' }>,
): ThreadState {
	const hasUsage =
		event.contextTokens !== undefined ||
		event.contextWindowTokens !== undefined ||
		event.cost !== undefined ||
		event.costDescription !== undefined
	// Each notice is the whole picture the engine has: a figure it left out is gone, not kept.
	const usage: ThreadUsage | undefined = hasUsage
		? {
				...(event.contextTokens === undefined ? {} : { contextTokens: event.contextTokens }),
				...(event.contextWindowTokens === undefined
					? {}
					: { contextWindowTokens: event.contextWindowTokens }),
				...(event.contextMeasuredBy ? { measuredBy: event.contextMeasuredBy } : {}),
				...(event.cost === undefined ? {} : { cost: event.cost }),
				...(event.costDescription === undefined ? {} : { costDescription: event.costDescription }),
			}
		: thread.usage
	// Only a pass that says what it shortened summarised the conversation; clearing old tool output
	// alone says nothing, and keeps the passing note.
	const shortened =
		event.compaction === 'finished' &&
		event.tokensBefore !== undefined &&
		event.tokensAfter !== undefined &&
		thread.timeline.length > 0
			? ({
					kind: 'shortened',
					id: `${thread.turn}:${thread.timeline.length}`,
					turn: thread.turn,
					tokensBefore: event.tokensBefore,
					tokensAfter: event.tokensAfter,
				} satisfies ShortenedEntry)
			: undefined
	// A pass that failed leaves its line too, once a turn: an engine may try again at every step.
	if (
		event.compaction === 'failed' &&
		thread.compaction?.state === 'running' &&
		!thread.timeline.some(
			(entry) => entry.kind === 'shortened' && entry.failed && entry.turn === thread.turn,
		)
	)
		return {
			...thread,
			...(usage ? { usage } : {}),
			compaction: undefined,
			timeline: [
				...thread.timeline,
				{
					kind: 'shortened',
					id: `${thread.turn}:${thread.timeline.length}`,
					turn: thread.turn,
					tokensBefore: 0,
					tokensAfter: 0,
					failed: true,
				},
			],
		}
	if (shortened)
		return {
			...thread,
			...(usage ? { usage } : {}),
			compaction: undefined,
			timeline: [...thread.timeline, shortened],
		}
	const compaction: ThreadState['compaction'] =
		event.compaction === 'started'
			? { state: 'running' }
			: event.compaction === 'finished'
				? {
						state: 'done',
						...(event.tokensBefore === undefined ? {} : { tokensBefore: event.tokensBefore }),
						...(event.tokensAfter === undefined ? {} : { tokensAfter: event.tokensAfter }),
					}
				: event.compaction === 'failed'
					? undefined
					: thread.compaction
	return { ...thread, ...(usage ? { usage } : {}), compaction }
}
function applyEventCore(previous: ThreadState, event: DesktopEvent): ThreadState {
	if (event.kind === 'connection' || event.kind === 'background-work-status') return previous
	if (event.revision !== undefined && event.revision <= previous.revision) return previous
	let thread = event.revision === undefined ? previous : { ...previous, revision: event.revision }
	if (event.kind === 'turn-state') return { ...thread, turnLedger: event.ledger }
	if (event.kind === 'attachment-previews-evicted') {
		const ids = new Set(event.attachmentIds)
		let changed = false
		const messages = thread.messages.map((message) => {
			if (!message.attachments?.some((file) => ids.has(file.id) && file.preview !== undefined))
				return message
			changed = true
			return {
				...message,
				attachments: message.attachments.map((file) => {
					if (!ids.has(file.id) || file.preview === undefined) return file
					const { preview: _preview, ...metadata } = file
					return metadata
				}),
			}
		})
		return changed ? { ...thread, messages } : thread
	}
	if (event.kind === 'tasks')
		return {
			...thread,
			tasks: event.tasks ?? thread.tasks,
			tasksNotice: event.notice,
		}
	if (event.kind === 'task') {
		const index = thread.tasks.findIndex((task) => task.taskId === event.task.taskId)
		const tasks = [...thread.tasks]
		if (event.deleted) {
			if (index >= 0) tasks.splice(index, 1)
		} else if (index < 0) tasks.push(event.task)
		// An update keeps the task's place in the list.
		else tasks[index] = event.task
		return { ...thread, tasks }
	}
	if (event.kind === 'prompt-unsent') {
		const index = thread.messages.findIndex(
			(message) => message.role === 'user' && message.messageId === event.messageId,
		)
		if (index < 0 || thread.messages[index]?.unsent) return thread
		const messages = [...thread.messages]
		messages[index] = { ...(messages[index] as ChatMessage), unsent: true }
		return { ...thread, messages }
	}
	if (event.kind === 'prompt') {
		const turn = thread.turn + 1
		const at = timestamp(event.at)
		// A message sent again replaces its unsent copy: the copy was never part of the conversation.
		const resent = event.repeatFailed
			? thread
			: withoutUnsent(thread, event.prompt, event.messageId)
		return {
			...(event.repeatFailed || event.wake
				? thread
				: appendMessage(resent, turn, {
						role: 'user',
						text: event.prompt,
						...(event.messageId ? { messageId: event.messageId } : {}),
						...(event.command ? { command: true as const } : {}),
						...(event.pasted?.length ? { pasted: event.pasted } : {}),
						...(event.notice ? { notice: event.notice } : {}),
						...(at === undefined ? {} : { time: { at, source: 'host' as const } }),
						...(event.attachments?.length ? { attachments: event.attachments } : {}),
					})),
			turn,
			liveInputSupported: thread.liveInputSupported,
			liveInputs: [],
			turns: {
				...thread.turns,
				[turn]: {
					...(at === undefined ? {} : { startedAt: at }),
					...(event.wakeRun ? { wakeRunId: event.wakeRun } : {}),
					...(event.wake ? { wake: true as const } : {}),
				},
			},
			error: undefined,
			stopReason: undefined,
			reason: undefined,
			result: undefined,
			retry: undefined,
			retryNotice: undefined,
			retryClosable: undefined,
			retryUnknownUsage: undefined,
			handoff: undefined,
			activity: undefined,
			activeToolIds: [],
			activeReasoningId: undefined,
			responding: false,
		}
	}
	if (event.kind === 'live-input') {
		if (event.status === 'queued') {
			const left = {
				...thread,
				liveInputs: thread.liveInputs.filter((item) => item.id !== event.inputId),
			}
			// A bubble placed only on the strength of a later reply goes back with its message.
			const assumed = thread.liveInputs.some((item) => item.id === event.inputId && item.assumed)
			if (!event.withdrawn && !assumed) return left
			return removeMessages(
				left,
				left.messages.flatMap((message, index) =>
					message.messageId === `live:${event.inputId}` ? [index] : [],
				),
			)
		}
		const prior = thread.liveInputs.find((item) => item.id === event.inputId)
		if (event.status === 'delivered' && prior?.assumed)
			return {
				...thread,
				liveInputs: thread.liveInputs.map((item) => {
					if (item.id !== event.inputId) return item
					const { assumed: _, ...confirmed } = item
					return confirmed
				}),
			}
		if (
			prior?.status === 'delivered' ||
			(prior?.status === event.status && prior.prompt === event.prompt)
		)
			return thread
		const timelineIndex = prior?.timelineIndex ?? thread.timeline.length
		const time = prior?.time ?? observedTime(event.at)
		const liveInputs = [
			...thread.liveInputs.filter((item) => item.id !== event.inputId),
			{
				id: event.inputId,
				prompt: event.prompt,
				status: event.status,
				timelineIndex,
				...(time ? { time } : {}),
			},
		]
		if (event.status !== 'delivered' || !prior) return { ...thread, liveInputs }
		return placeDeliveredInput(
			{ ...thread, liveInputs },
			event.inputId,
			event.atEnd ? thread.timeline.length : timelineIndex,
		)
	}
	if (event.kind === 'undo-status') {
		const undo = { ...thread.undo }
		for (const turn of event.turns) {
			const before = undo[turn.turnId]
			// The time is this window's observation; keep it while the status it belongs to stands.
			const undoneAt =
				turn.undoneAt ??
				(before && before.status === turn.status && turn.status !== 'applied'
					? before.undoneAt
					: undefined)
			undo[turn.turnId] = { ...turn, ...(undoneAt === undefined ? {} : { undoneAt }) }
		}
		return { ...thread, undo }
	}
	if (event.kind === 'context-cut') return { ...thread, contextCuts: event.lines }
	if (event.kind === 'saving') {
		const restored = event.saving.state === 'restored'
		// What was dropped once stays lost, however often saving works again afterwards.
		const lost =
			(thread.lostParts ?? 0) +
			(event.saving.state === 'restored' ? (event.saving.dropped ?? 0) : 0)
		const whole = restored && !lost
		return {
			...thread,
			saving:
				event.saving.state === 'restored' && lost
					? { ...event.saving, dropped: lost }
					: event.saving,
			...(lost ? { lostParts: lost } : {}),
			// Only the turn that began to fail can be confirmed whole by this.
			unsavedSince: !whole
				? (thread.unsavedSince ?? thread.turn)
				: thread.unsavedSince === thread.turn
					? undefined
					: thread.unsavedSince,
		}
	}
	if (event.kind === 'model-refusal') {
		const found = Object.entries(thread.turns).find(([, state]) => state.turnId === event.turnId)
		const turn = event.turnId && found ? Number(found[0]) : thread.turn
		const state = thread.turns[turn]
		return {
			...thread,
			turns: {
				...thread.turns,
				[turn]: {
					...state,
					refusal: event.step && foldRefusal(state?.refusal, event.step),
				},
			},
		}
	}
	if (event.kind === 'tool-servers')
		return { ...thread, missingToolServers: event.missing.length ? event.missing : undefined }
	if (event.kind === 'retry-status')
		return {
			...thread,
			retry: event.retry,
			retryNotice: event.notice,
			retryClosable: event.closable,
			retryUnknownUsage: event.unknownUsage,
			handoff: event.handoff,
		}
	if (event.kind === 'turn-closed' && event.withdrawn) return withdrawTurn(thread, thread.turn)
	if (event.kind === 'exchange-replaced')
		return replaceExchange(thread, event.messageId, event.byMessageId, {
			rewound: event.rewound,
		})
	if (event.kind === 'rewind-marked') {
		// The newest line with no name yet is the rewind just sent.
		let at = thread.timeline.length - 1
		for (; at >= 0; at--) {
			const entry = thread.timeline[at]
			if (entry?.kind === 'rewind' && entry.rewindId === undefined) break
		}
		const line = thread.timeline[at]
		if (line?.kind !== 'rewind') return thread
		const { rewindId, restoresSeq, markedAt } = event
		const timeline = [...thread.timeline]
		timeline[at] = { ...line, rewindId, restoresSeq, at: markedAt }
		return { ...thread, timeline }
	}
	if (event.kind === 'history-replaced')
		return {
			...event.thread,
			// What the log does not say of the conversation as it is held.
			liveInputSupported: thread.liveInputSupported,
			tasks: thread.tasks,
			...(thread.commandsMovable ? { commandsMovable: true as const } : {}),
			...(thread.undo ? { undo: thread.undo } : {}),
			revision: thread.revision,
			queued: thread.queued,
			queuedItems: thread.queuedItems,
			...(thread.conversationAllows ? { conversationAllows: thread.conversationAllows } : {}),
		}
	if (event.kind === 'turn-closed')
		return {
			...thread,
			turns: {
				...thread.turns,
				[thread.turn]: { ...thread.turns[thread.turn], reason: 'abandoned' },
			},
			error: undefined,
			reason: 'abandoned',
			retry: undefined,
			retryNotice: undefined,
			retryClosable: undefined,
			retryUnknownUsage: undefined,
			handoff: undefined,
			running: false,
		}
	if (event.kind === 'retry') {
		const turn =
			Object.entries(thread.turns).find(([, state]) => state.turnId === event.turnId)?.[0] ??
			thread.turn
		const attempted = abandonedAttempt({ ...thread, turn: Number(turn) }, true)
		const at = timestamp(event.at)
		return {
			...attempted,
			turns: {
				...thread.turns,
				[turn]: {
					...thread.turns[Number(turn)],
					turnId: event.turnId,
					endedAt: undefined,
					error: undefined,
					failure: undefined,
					stopReason: undefined,
					reason: undefined,
					result: undefined,
					refusal: undefined,
					// A new attempt: its clock starts here, with none of the earlier waits in it.
					...(at === undefined
						? {}
						: {
								startedAt: at,
								waitedMs: undefined,
								waitingSince: undefined,
								resumedAt: undefined,
								retried: true as const,
							}),
				},
			},
			error: undefined,
			stopReason: undefined,
			reason: undefined,
			result: undefined,
			retry: undefined,
			retryNotice: undefined,
			retryClosable: undefined,
			retryUnknownUsage: undefined,
			handoff: undefined,
			activity: undefined,
			activeToolIds: [],
			activeReasoningId: undefined,
			responding: false,
		}
	}
	if (event.kind === 'state')
		return {
			...thread,
			running: event.running,
			turns:
				event.error && thread.stopReason === 'error' && !thread.turns[thread.turn]?.error
					? { ...thread.turns, [thread.turn]: { ...thread.turns[thread.turn], error: event.error } }
					: thread.turns,
			retryLastTurnUnavailable: event.retryLastTurnUnavailable,
			// A settled turn has nothing left to confirm; pending/unknown and assumed ones stay.
			liveInputs: event.running
				? thread.liveInputs
				: thread.liveInputs.filter((item) => item.status !== 'delivered' || item.assumed),
			liveInputSupported: event.liveInputSupported === true,
			replyModel: event.replyModel,
			commandsMovable: event.commandsMovable,
			activity: event.running ? thread.activity : undefined,
			providerWait: event.running ? thread.providerWait : undefined,
			activeToolIds: event.running ? thread.activeToolIds : [],
			activeReasoningId: event.running ? thread.activeReasoningId : undefined,
			responding: event.running && thread.responding,
			queued: event.queued,
			queuedItems: event.queuedItems ?? [],
			...(event.error ? { error: event.error } : event.clearError ? { error: undefined } : {}),
		}
	if (event.kind === 'activity') {
		if (!thread.running || thread.stopReason !== undefined) return thread
		const dropped = event.phase === 'attempt-dropped'
		const last = thread.timeline.at(-1)
		return {
			// What a thrown-away attempt showed goes with it, and a wait it was in is over.
			...(dropped ? { ...abandonedAttempt(thread, false), providerWait: undefined } : thread),
			activity: {
				phase: event.phase,
				at: event.at,
				...(event.line ? { line: event.line } : {}),
			},
			...(event.phase === 'model' || dropped
				? { activeReasoningId: undefined, responding: false }
				: {}),
			// Arguments arriving end the thought, and a wait for the provider with it.
			...(event.phase === 'tool-input'
				? { activeReasoningId: undefined, providerWait: undefined }
				: {}),
			...(event.phase === 'model'
				? { priorThoughtId: last?.kind === 'reasoning' ? last.id : undefined }
				: {}),
		}
	}
	if (event.kind === 'computer-backend') return { ...thread, computerBackend: event.backend }
	if (event.kind === 'computer-frame')
		return { ...thread, computerFrames: keepFrames(thread.computerFrames ?? [], event.frame) }
	if (event.kind === 'computer-step')
		return { ...thread, computerSteps: keepSteps(thread.computerSteps ?? [], event.step) }
	if (event.kind === 'computer-apps')
		return {
			...thread,
			computerApps: {
				granted: event.granted,
				used: event.used,
				...(event.always ? { always: event.always } : {}),
			},
		}
	if (event.kind === 'conversation-allows') return { ...thread, conversationAllows: event.allows }
	if (event.kind === 'settings-waiting') return { ...thread, settingsWaiting: true }
	if (event.kind === 'permission') {
		// Its settlement already came: the card is over before it was drawn.
		if (thread.settledPermissions?.includes(event.request.id)) return thread
		const index = thread.permissions.findIndex((permission) => permission.id === event.request.id)
		const permissions = [...thread.permissions]
		if (index < 0) {
			// A project tool server's approval card is the host's, not the turn's: the turn's own
			// permissions and questions are shown before it, whenever each arrived.
			const firstHost = isHostCard(event.request) ? -1 : permissions.findIndex(isHostCard)
			if (firstHost < 0) permissions.push(event.request)
			else permissions.splice(firstHost, 0, event.request)
		} else permissions[index] = event.request
		// The first open request starts a wait: the turn's clock stops counting from here. A thread's
		// question holds no reply, so it counts for nothing here.
		const at = timestamp(event.at)
		const state = thread.turns[thread.turn]
		return {
			...thread,
			...askedBy(thread, event.request),
			...(event.request.question?.elicitation
				? {
						serviceAsks: serviceAsked(
							thread.serviceAsks,
							event.request.id,
							event.request.question.elicitation,
						),
					}
				: {}),
			permissions,
			...(!outlivesTurn(event.request) &&
			thread.permissions.every(outlivesTurn) &&
			at !== undefined &&
			state &&
			state.waitingSince === undefined
				? { turns: { ...thread.turns, [thread.turn]: { ...state, waitingSince: at } } }
				: {}),
		}
	}
	if (event.kind === 'permission-cleared') {
		// Clearing everything at once is the turn ending; what still waited never ran. A thread's
		// question is not the turn's and stays until it is named.
		const calls = event.requestId
			? []
			: thread.permissions
					.filter((permission) => !outlivesTurn(permission))
					.flatMap((permission) =>
						permission.calls.map((call) => ({ id: call.id, name: call.name })),
					)
		const permissions = event.requestId
			? thread.permissions.filter((permission) => permission.id !== event.requestId)
			: thread.permissions.filter(outlivesTurn)
		const settledPermissions = event.requestId
			? [
					...(thread.settledPermissions ?? []).filter((id) => id !== event.requestId),
					event.requestId,
				].slice(-MAX_SETTLED_PERMISSIONS)
			: thread.settledPermissions
		// The last answer ends the wait; its length is kept out of the turn's total.
		const at = timestamp(event.at)
		const state = thread.turns[thread.turn]
		const ended =
			permissions.every(outlivesTurn) && state?.waitingSince !== undefined
				? (() => {
						const { waitingSince, ...rest } = state
						return {
							...rest,
							waitedMs:
								(state.waitedMs ?? 0) + (at === undefined ? 0 : Math.max(0, at - waitingSince)),
							...(at === undefined ? {} : { resumedAt: at }),
						}
					})()
				: undefined
		const serviceAsks = serviceAnswered(thread.serviceAsks, event.requestId)
		return {
			...thread,
			permissions,
			...(serviceAsks ? { serviceAsks } : {}),
			...(settledPermissions ? { settledPermissions } : {}),
			...(ended ? { turns: { ...thread.turns, [thread.turn]: ended } } : {}),
			...(calls.length ? { unanswered: { turn: thread.turn, calls } } : {}),
		}
	}
	if (event.kind !== 'update') return thread
	const update = event.update
	if (update.kind === 'media_omitted') return { ...thread, mediaNotice: update.text }
	if (update.kind === 'provider_retry') {
		const at = timestamp(event.at)
		if (at === undefined) return thread
		return {
			...abandonedAttempt(thread, update.resumed === true),
			// A call that was being written went with the attempt.
			...(thread.activity?.phase === 'tool-input' ? { activity: undefined } : {}),
			providerWait: {
				at,
				delayMs: Math.max(0, update.delayMs),
				attempt: update.attempt,
				maxRetries: update.maxRetries,
				throttled: update.status === 429,
				...(update.waiting ? { waiting: update.waiting } : {}),
			},
		}
	}
	// Anything else happening in the turn means the wait is over.
	if (thread.providerWait) thread = { ...thread, providerWait: undefined }
	if (update.kind === 'stop_hook') {
		const at = timestamp(event.at)
		if (!thread.running || thread.stopReason !== undefined || at === undefined) return thread
		// Every hook begins and ends on its own: the words stay until the last one has.
		const count = (thread.stopHooks?.count ?? 0) + (update.running ? 1 : -1)
		return {
			...thread,
			stopHooks: count > 0 ? { count, since: thread.stopHooks?.since ?? at } : undefined,
		}
	}
	if (update.kind === 'auto_review') {
		const { [update.toolCallId]: _before, ...others } = thread.reviewing ?? {}
		const reviewing =
			update.status === 'started'
				? { ...others, [update.toolCallId]: update.subject ?? '' }
				: others
		return { ...thread, reviewing: Object.keys(reviewing).length > 0 ? reviewing : undefined }
	}
	const turn = updateTurn(thread, update)
	const current = turn === thread.turn
	// The settled answer remains authoritative even if a delayed stream tail
	// arrives after its rejected/provisional row was removed.
	if (
		thread.turns[turn]?.stopReason !== undefined &&
		update.kind !== 'turn_ended' &&
		update.kind !== 'tool_call'
	)
		return thread
	if (
		'turnId' in update &&
		update.turnId &&
		thread.turns[turn]?.turnId &&
		thread.turns[turn]?.turnId !== update.turnId
	)
		return thread
	if ('turnId' in update && update.turnId && !thread.turns[turn]?.turnId) {
		const early = thread.unplacedOutcomes?.[update.turnId]
		const { [update.turnId]: _placed, ...rest } = thread.unplacedOutcomes ?? {}
		const choice = thread.unplacedChoices?.[update.turnId]
		const { [update.turnId]: _chosen, ...others } = thread.unplacedChoices ?? {}
		thread = {
			...thread,
			turns: {
				...thread.turns,
				[turn]: {
					...thread.turns[turn],
					turnId: update.turnId,
					...(early ? { outcome: early } : {}),
					...(choice ? { choice } : {}),
				},
			},
			...(early ? { unplacedOutcomes: rest } : {}),
			...(choice ? { unplacedChoices: others } : {}),
		}
	}
	if (update.kind === 'agent_message_chunk') {
		const partId = update.textPart?.id
		const last = thread.timeline.at(-1)
		const index = update.messageId
			? messageIndices(thread, turn, update.messageId).find(
					(index) => thread.messages[index]?.textPartId === partId,
				)
			: last?.kind === 'message' &&
					last.turn === turn &&
					thread.messages[last.index]?.role === 'assistant' &&
					!hasUnplacedSteer(thread)
				? last.index
				: undefined
		const prior = index === undefined ? undefined : thread.messages[index]
		if (prior?.status === 'completed') return thread
		const phase = update.textPart?.phase ?? update.phase ?? prior?.phase
		const time = prior?.time ?? observedTime(event.at)
		const message: ChatMessage = {
			...prior,
			role: 'assistant',
			text: (prior?.text ?? '') + update.text,
			...(time ? { time } : {}),
			...(update.messageId ? { messageId: update.messageId, status: 'pending' } : {}),
			...(partId ? { textPartId: partId } : {}),
			...(phase ? { phase } : {}),
		}
		thread =
			index === undefined
				? appendMessage(thread, turn, message)
				: replaceMessage(thread, index, message)
		return current ? { ...thread, responding: true, activeReasoningId: undefined } : thread
	}
	if (update.kind === 'agent_message') {
		thread = completedMessage(thread, turn, update, observedTime(event.at))
		return current ? { ...thread, responding: false, activeReasoningId: undefined } : thread
	}
	if (update.kind === 'agent_thought' || update.kind === 'agent_thought_chunk') {
		const last = thread.timeline.at(-1)
		const identity = update.blockId ?? update.messageId
		const id = identity
			? `${turn}:${identity}`
			: last?.kind === 'reasoning' &&
					last.turn === turn &&
					thread.reasoning[last.id]?.status === 'pending'
				? last.id
				: `${turn}:legacy-${Object.keys(thread.reasoning).length}`
		const prior = thread.reasoning[id]
		if (
			prior?.status === 'completed' &&
			(update.kind === 'agent_thought_chunk' || update.status === 'pending')
		)
			return thread
		const time = observedTime(event.at)
		const startedTime =
			prior?.startedTime ??
			(update.kind === 'agent_thought' && update.status === 'completed' ? undefined : time)
		const endedTime =
			prior?.endedTime ??
			(update.kind === 'agent_thought' && update.status === 'completed' ? time : undefined)
		const segment: ReasoningSegment = {
			text: (prior?.text ?? '') + (update.kind === 'agent_thought_chunk' ? update.text : ''),
			status: update.kind === 'agent_thought' ? update.status : 'pending',
			turn,
			...(update.messageId ? { messageId: update.messageId } : {}),
			...(update.blockId ? { blockId: update.blockId } : {}),
			...(startedTime ? { startedTime } : {}),
			...(endedTime ? { endedTime } : {}),
		}
		return {
			...thread,
			reasoning: { ...thread.reasoning, [id]: segment },
			timeline: prior ? thread.timeline : [...thread.timeline, { kind: 'reasoning', id, turn }],
			...(current
				? {
						activeReasoningId:
							segment.status === 'pending'
								? id
								: thread.activeReasoningId === id
									? undefined
									: thread.activeReasoningId,
						responding: false,
					}
				: {}),
		}
	}
	if (update.kind === 'tool_call') {
		const toolKey = `${turn}:${update.toolCallId}`
		const prior = thread.tools[toolKey]
		const callView =
			prior?.callView ?? (!update.progress && update.status === 'pending' ? update.view : undefined)
		// Sent with the first update only.
		const input = prior?.input ?? update.input
		const written = prior?.written ?? update.written
		const currentTool =
			update.progress && prior
				? { ...prior, ...update, status: prior.status, view: prior.view }
				: update
		const { historicalStatus: _historicalStatus, ...liveTool } = currentTool as ProjectedToolCall
		const time = observedTime(event.at)
		const startedTime = prior?.startedTime ?? (liveTool.status === 'pending' ? time : undefined)
		const endedTime = prior?.endedTime ?? (liveTool.status !== 'pending' ? time : undefined)
		const stoppedWhileRunning =
			prior?.stoppedWhileRunning ??
			(event.stopAsked === true &&
			prior?.status === 'pending' &&
			liveTool.status === 'failed' &&
			!liveTool.progress
				? true
				: undefined)
		const stoppedOutput =
			prior?.stoppedOutput ?? (stoppedWhileRunning ? prior?.progress?.output : undefined)
		const tool: ProjectedToolCall = {
			...withEditDiff(liveTool, callView),
			...(stoppedOutput ? { stoppedOutput } : {}),
			...(liveTool.skipped ? { historicalStatus: 'skipped' as const } : {}),
			...(stoppedWhileRunning ? { stoppedWhileRunning } : {}),
			...(prior?.childSessionId && !liveTool.childSessionId
				? { childSessionId: prior.childSessionId }
				: {}),
			callView,
			...(input ? { input } : {}),
			...(written === undefined ? {} : { written }),
			...(startedTime ? { startedTime } : {}),
			...(endedTime ? { endedTime } : {}),
		}
		const activeToolIds = thread.activeToolIds.filter((id) => id !== toolKey)
		if (current && thread.running && thread.stopReason === undefined && tool.status === 'pending')
			activeToolIds.push(toolKey)
		return {
			...thread,
			activeToolIds,
			...(current ? { responding: false, activeReasoningId: undefined } : {}),
			tools: { ...thread.tools, [toolKey]: tool },
			timeline: prior ? thread.timeline : [...thread.timeline, { kind: 'tool', id: toolKey, turn }],
		}
	}
	if (update.result !== undefined)
		thread = settledAnswer(thread, turn, update.result, update.messageId, observedTime(event.at))
	const at = timestamp(event.at)
	const failure = readTurnFailure(update.failure)
	// The reply the connection cut says so under itself, as it does when read back.
	if (failure?.cutOff) thread = markCutReply(thread, turn)
	return {
		...thread,
		turns: {
			...thread.turns,
			[turn]: {
				...thread.turns[turn],
				...(at === undefined || thread.turns[turn]?.endedAt !== undefined ? {} : { endedAt: at }),
				stopReason: update.stopReason,
				...(update.error ? { error: update.error } : {}),
				...(failure ? { failure } : {}),
				...(update.reason === undefined ? {} : { reason: update.reason }),
				...(update.result === undefined ? {} : { result: update.result }),
			},
		},
		...(current
			? {
					stopReason: update.stopReason,
					liveInputSupported: false,
					reason: update.reason,
					result: update.result,
					activity: undefined,
					activeToolIds: [],
					activeReasoningId: undefined,
					responding: false,
					...(update.error ? { error: update.error } : {}),
				}
			: {}),
	}
}

/** Queued messages only drain after a clean `end_turn`; after a stop or error they wait. */
export function queueParked(
	thread: Pick<ThreadState, 'running' | 'queuedItems' | 'stopReason'>,
): boolean {
	return !thread.running && thread.queuedItems.length > 0 && thread.stopReason !== 'end_turn'
}
