import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
	type ThreadState,
	type TimelineEntry,
	isDivider,
	threadPhase,
} from '../shared/projection.js'
import { COMPACTING_TEXT, compactedText } from './context-ring.js'
import { isDecisionTool } from './decision-model.js'
import { providerWaitAnnouncement, providerWaitText } from './friendly-errors.js'
import { reducedMotion } from './motion-setting.js'
import { type SendRecord, sentMessages } from './outgoing-message.js'
import { isTaskEntry, isToolLoadEntry } from './plan-row.js'
import { runFadeMs } from './reply-pace.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'
import {
	actionRunLabel,
	declinedPhrase,
	elapsedLabel,
	runActionOf,
	thoughtLabel,
	transcriptOutcome,
	turnDurationMs,
} from './transcript-layout.js'
import { turnChanges } from './turn-changes.js'

export const transcriptMotion = {
	entry: { duration: 120, easing: 'ease-out' },
	/** New words on a live line rise into place. */
	phase: { duration: 150, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
	/** The clock beside them slides to its new place a little after. */
	clock: { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
	frame: { duration: 260, easing: 'cubic-bezier(0.42, 0, 0.58, 1)' },
	/** A message the person has just sent settles in with a small overshoot. */
	pop: { duration: 450, easing: 'cubic-bezier(0.34, 1.3, 0.64, 1)' },
	/** A reply being written comes up into place, once, with a little more of one. */
	rise: { duration: 1_100, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
} as const

/** Where a reply's first words come from. Only the place moves: the words bring their own fade. */
export const replyRiseFrames: Keyframe[] = [
	{ transform: 'translateY(10px)' },
	{ transform: 'none' },
]

/**
 * Where a sent message starts from: a little smaller and lower, anchored to its own edge. It is
 * solid from the first frame: it is already there, it only settles.
 */
export const sentMessageFrames: Keyframe[] = [
	{ transform: 'scale(0.92) translateY(6px)', transformOrigin: '100% 50%' },
	{ transform: 'none', transformOrigin: '100% 50%' },
]

/**
 * What can follow a reply's words: a line of work, a reply's action row, cards. One that arrives
 * while words above it are still fading waits for them, all but their last 100 ms.
 */
const FOLLOWERS =
	'.turn-activity, .message.assistant > .message-footer, .output-files, .thread-cards, .thread-suggestions, .plan-box'
const followTiming = { duration: 200, easing: 'ease-out', fill: 'backwards' } as const
/** The one keyframe: each comes up to whatever opacity it rests at. */
const followFrames: Keyframe[] = [{ opacity: 0, offset: 0 }]
const FOLLOW_EARLY_MS = 100

/** How long the words that stand above `element` still have to fade, in milliseconds. */
function textStillFading(runs: readonly Element[], element: Element, now: number): number {
	let left = 0
	for (const run of runs) {
		// Only words that are read before it: 4 is DOCUMENT_POSITION_FOLLOWING.
		if (run.contains(element) || !(run.compareDocumentPosition(element) & 4)) continue
		left = Math.max(left, Number(run.getAttribute('data-run-at')) + runFadeMs - now)
	}
	return left
}

/** A sent message not drawn within this long after Enter arrives without a movement. */
const LATE_FOR_POP_MS = 2_000

export function transcriptEntryKey(entry: TimelineEntry): string {
	return entry.kind === 'message' ? `message-${entry.index}` : `${entry.kind}-${entry.id}`
}

function compactionText(compaction: NonNullable<ThreadState['compaction']>): string {
	return compaction.state === 'running' ? COMPACTING_TEXT : compactedText(compaction)
}

/** What the status says while an approval is open: the turn is stopped on the person, not working. */
export const WAITING_FOR_YOU = 'Waiting for you'

/** What the status says while the person's own use of the computer holds a run and the engine gave no words. */
export const PAUSED_FOR_YOU = 'Paused: you are using the computer. Going on when you stop.'

/** The engine's phases that name a cause. The others say nothing the mark does not already say. */
function engineActivityLabel(thread: ThreadState): string | undefined {
	if (thread.activity?.phase === 'computer-paused') return thread.activity.line ?? PAUSED_FOR_YOU
	if (thread.activity?.phase === 'computer-start') return 'Starting the computer helper'
}

/** How much of a command or path the status line carries. */
const REVIEW_SUBJECT_SHOWN = 60

/** What the status says while auto mode's check is judging calls; undefined with none under review. */
export function reviewingText(thread: ThreadState, terse = false): string | undefined {
	const subjects = Object.values(thread.reviewing ?? {})
	if (subjects.length === 0) return undefined
	if (subjects.length > 1) return `Reviewing ${subjects.length} actions`
	const subject = subjects[0]?.replace(/\s+/g, ' ').trim()
	// With the work folded away the action under review is not named.
	if (terse || !subject) return 'Reviewing an action'
	return subject.length > REVIEW_SUBJECT_SHOWN
		? `Reviewing ${subject.slice(0, REVIEW_SUBJECT_SHOWN - 1)}…`
		: `Reviewing ${subject}`
}

/** What there is to know about the live turn, in words; undefined while the mark says enough. */
export function livePhaseLabel(thread: ThreadState): string | undefined {
	const phase = threadPhase(thread)
	if (phase === 'idle') return undefined
	if (phase === 'waiting') return WAITING_FOR_YOU
	if (thread.compaction) return compactionText(thread.compaction)
	const reviewing = reviewingText(thread)
	if (reviewing) return reviewing
	const activity = engineActivityLabel(thread)
	if (activity) return activity
	return phase === 'thinking' ? 'Thinking' : undefined
}

const compactCount = new Intl.NumberFormat('en', {
	notation: 'compact',
	maximumFractionDigits: 1,
})

/**
 * About how many tokens the model has written in the running turn, thoughts included, at four
 * characters a token; undefined while it has written nothing.
 */
export function writtenLabel(thread: ThreadState): string | undefined {
	let characters = 0
	for (const entry of thread.timeline) {
		if (entry.turn !== thread.turn) continue
		if (entry.kind === 'message') {
			const message = thread.messages[entry.index]
			if (message?.role === 'assistant') characters += message.text.length
		} else if (entry.kind === 'reasoning')
			characters += thread.reasoning[entry.id]?.text.length ?? 0
	}
	const tokens = Math.round(characters / 4)
	if (tokens < 1) return undefined
	return `${compactCount.format(tokens)} ${tokens === 1 ? 'token' : 'tokens'}`
}

/** A message this window sent that the app has not accepted yet, when the conversation ends in one. */
export function sendingSince(thread: ThreadState): number | undefined {
	if (thread.running) return undefined
	const last = thread.messages.at(-1)
	return last?.sending ? (last.time?.at ?? Date.now()) : undefined
}

/** The clock joins the mark only after this long. */
export const SHOWN_ELAPSED_MS = 2_000
/** After this long with nothing new, one line says the reply is still awaited. */
export const SLOW_REPLY_MS = 30_000
export const SLOW_REPLY = 'Still waiting for a reply'
/** A running step keeps its words at least this long before the next step's words take over. */
export const STEP_DWELL_MS = 2_000

export interface LiveIndicator {
	/** Something is under way. */
	present: boolean
	/** What is going on, in one word or phrase, said before the time. Unset only with nothing under way. */
	words?: string
	mark: 'running' | 'waiting'
	clock: boolean
	/** What a screen reader hears. */
	spoken: string
	/** The words are a running step's own, which are held against the next step's. */
	step?: true
	/** The words name a command or path: they keep to one line and are cut at the end. */
	subject?: true
	/** Nothing names this moment: a step ended and neither the next one, a thought nor the reply has begun. */
	gap?: true
}

/** A hook that runs when a reply ends is named once it has run this long. */
export const STOP_HOOKS_SHOWN_MS = 1_000
export const STOP_HOOKS_RUNNING = 'Running Stop hooks…'

/** The word for an open thought, on the live line. */
export const THINKING = 'Thinking'

/** What the line says from the moment the person asks the reply to stop until it ends. */
export const STOPPING = 'Stopping…'

const nothing: LiveIndicator = { present: false, mark: 'running', clock: false, spoken: '' }

/**
 * The one place the live status is decided: the mark, the clock and the words of the work header,
 * of the row under the conversation and of the other chats. There is always one word or phrase and
 * then the time: a named cause or the running step, else "Thinking" while a thought is open, else
 * "Working". No thought is guessed for a model that reports no thinking.
 */
export function liveIndicator(
	thread: ThreadState,
	input: {
		/** The running step, where this line is the one that names it. */
		step?: LiveStep
		/** The person asked this reply to stop: the line says so, without a clock, until it ends. */
		stopping?: boolean
		/** Nothing new for a long while (`useSlowReply`). */
		slow?: boolean
		/** Only the answers are shown: no action is named. */
		terse?: boolean
		now?: number
		/** The provider's product name, for the wait line. */
		provider?: string
	} = {},
): LiveIndicator {
	const phase = threadPhase(thread)
	// A message on its way has no reply yet: whatever the last turn left behind says nothing of it.
	const sending = sendingSince(thread) !== undefined
	if (phase === 'idle' && !sending) return nothing
	const quiet = sending ? 'Sending' : 'Working'
	const say = (words: string, rest: Partial<LiveIndicator> = {}): LiveIndicator => ({
		present: true,
		words,
		mark: 'running',
		clock: true,
		spoken: words,
		...rest,
	})
	const still = { mark: 'waiting', clock: false } as const
	const { step, slow } = input
	const thinking = phase === 'thinking'
	if (sending) return say(slow ? SLOW_REPLY : quiet)
	if (phase === 'waiting') return say(WAITING_FOR_YOU, still)
	// The press is answered at once, over the running step and every named wait. Stop also comes from
	// "Send now" and the working pill, which the turn's ledger alone tells of.
	if (input.stopping || thread.turnLedger?.phase === 'stopping')
		return say(STOPPING, { clock: false })
	if (thread.activity?.phase === 'computer-paused')
		return say(engineActivityLabel(thread) ?? quiet, still)
	if (thread.compaction) return say(compactionText(thread.compaction))
	if (thread.providerWait) {
		const name = input.provider ?? 'the provider'
		return say(providerWaitText(thread.providerWait, input.now ?? Date.now(), name), {
			spoken: providerWaitAnnouncement(thread.providerWait, name),
		})
	}
	if (thread.activity?.phase === 'computer-start') return say(engineActivityLabel(thread) ?? quiet)
	const reviewing = reviewingText(thread, input.terse)
	if (reviewing) return say(reviewing, { subject: true })
	// An agent whose call has returned works on beside the reply: its own row names it, not this
	// line, whose words would otherwise change with every short thought of the reply.
	if (step && !step.detached)
		return say(step.label, step.state === 'waiting' ? still : { step: true })
	if (thread.stopHooks && (input.now ?? Date.now()) - thread.stopHooks.since >= STOP_HOOKS_SHOWN_MS)
		return say(STOP_HOOKS_RUNNING)
	if (slow && phase === 'working') return say(SLOW_REPLY)
	if (thinking) return say(THINKING)
	return say(quiet, phase === 'responding' ? {} : { gap: true })
}

/** Changes when anything new arrives, so the wait for it starts over. */
function progressOf(thread: ThreadState, sending: boolean): string {
	const last = thread.timeline.at(-1)
	const written =
		last?.kind === 'message'
			? thread.messages[last.index]?.text.length
			: last?.kind === 'reasoning'
				? thread.reasoning[last.id]?.text.length
				: undefined
	const thought = thread.activeReasoningId
		? thread.reasoning[thread.activeReasoningId]?.text.length
		: undefined
	return [
		thread.turn,
		thread.timeline.length,
		written,
		thought,
		thread.activeToolIds.map((id) => thread.tools[id]?.status).join(),
		thread.turns[thread.turn]?.startedAt,
		sending,
		thread.permissions.length,
	].join('|')
}

/**
 * Whether the reply has been silent for `SLOW_REPLY_MS`. A wait that has a name of its own stops
 * the count, and so does a call being written: its arguments arrive, though nothing of them is
 * drawn. A transcript drawn again starts it over, so the line can come late and never early.
 */
export function useSlowReply(thread: ThreadState, on = true): boolean {
	const phase = threadPhase(thread)
	const sending = sendingSince(thread) !== undefined
	const named =
		!sending &&
		(phase === 'idle' ||
			phase === 'waiting' ||
			thread.providerWait !== undefined ||
			thread.stopHooks !== undefined ||
			thread.compaction?.state === 'running' ||
			thread.activity?.phase === 'tool-input' ||
			thread.reviewing !== undefined ||
			engineActivityLabel(thread) !== undefined)
	const progress = on && !named ? progressOf(thread, sending) : undefined
	return useStillSame(progress)
}

/** Whether `progress` has stayed the same for `SLOW_REPLY_MS`; undefined waits for nothing. */
export function useStillSame(progress: string | undefined): boolean {
	const [late, setLate] = useState<string>()
	useEffect(() => {
		setLate(undefined)
		if (progress === undefined) return
		const timer = window.setTimeout(() => setLate(progress), SLOW_REPLY_MS)
		return () => window.clearTimeout(timer)
	}, [progress])
	return progress !== undefined && late === progress
}

/**
 * The words to show now: a running step's stay `STEP_DWELL_MS` before another step's replace them,
 * so quick steps do not flicker. Anything else, and a new turn, replaces them at once. The screen
 * and the accessible name both read this, so they change together.
 */
export function useStepDwell(
	words: string | undefined,
	step: boolean,
	scope: string,
): string | undefined {
	const held = useRef({ words, step, scope, since: Date.now() })
	const [, redraw] = useState(0)
	const kept = held.current
	const wait =
		step && kept.step && words !== kept.words && scope === kept.scope
			? STEP_DWELL_MS - (Date.now() - kept.since)
			: 0
	if (wait <= 0 && (words !== kept.words || step !== kept.step || scope !== kept.scope))
		held.current = { words, step, scope, since: Date.now() }
	useEffect(() => {
		if (wait <= 0) return
		const timer = window.setTimeout(() => redraw((count) => count + 1), wait)
		return () => window.clearTimeout(timer)
	})
	return held.current.words
}

/**
 * The words of a live line: the indicator's own, but the last step's stay through the gap after it,
 * and through a retry wait on a work header, until the reply, a thought or the next step says
 * something else. A wait for the person, or any other named state, lets them go. The words are then
 * held against quick changes as `useStepDwell` holds them.
 */
export function useLineWords(
	indicator: Pick<LiveIndicator, 'words' | 'step' | 'gap'> | undefined,
	scope: string,
	/** The line stands through a retry wait, which is said on another line. */
	waitingToRetry = false,
): string | undefined {
	const last = useRef<{ words: string | undefined; scope: string }>(undefined)
	if (indicator?.step) last.current = { words: indicator.words, scope }
	else if (indicator && !indicator.gap) last.current = undefined
	const between = indicator ? indicator.gap === true : waitingToRetry
	const kept = between && last.current?.scope === scope ? last.current.words : undefined
	return useStepDwell(
		kept ?? indicator?.words,
		indicator?.step === true || kept !== undefined,
		scope,
	)
}

export interface LiveStage {
	text: string
	/** Where the words came from; only `waiting` holds still instead of shimmering. */
	source: 'waiting' | 'reasoning' | 'gap' | 'compaction' | 'compacted'
}

/** What the live block's bottom line says, and which row it replaces. */
export interface LiveStatus {
	/** Undefined when the block already shows the live element itself. */
	stage?: LiveStage
	/** The reasoning row the status line stands in for; not drawn while it is the newest entry. */
	hiddenReasoningId?: string
}

const stageMax = 80

/** Plain words: the markdown a model writes in a headline never reaches the status line. */
function stripMarkdown(text: string): string {
	return text
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*)/, '')
		.replace(/[*_`~]+/g, '')
		.replace(/\s+/g, ' ')
		.trim()
}

/** Cut at a word boundary, with an ellipsis, so the line never wraps or reads half a word. */
export function clipStage(text: string, max = stageMax): string {
	if (text.length <= max) return text
	const cut = text.slice(0, max - 1)
	const space = cut.lastIndexOf(' ')
	return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '')}…`
}

/**
 * The stage a model stated in `text`: a leading bold run, else the first sentence. Undefined while it
 * is still being written, so a half-streamed headline never reaches the screen.
 */
export function statedStage(text: string, finished: boolean): string | undefined {
	const trimmed = text.trimStart()
	if (!trimmed) return undefined
	const bold = /^\*\*([\s\S]+?)\*\*/.exec(trimmed)
	if (bold) {
		const headline = stripMarkdown(bold[1] ?? '')
		return headline ? clipStage(headline) : undefined
	}
	// An opening bold run with no close yet is still being written.
	if (trimmed.startsWith('**') && !finished) return undefined
	const end = /[.!?…](?=\s|$)|\n/.exec(trimmed)
	if (!end && !finished) return undefined
	const sentence = stripMarkdown(
		end ? trimmed.slice(0, end.index + (end[0] === '\n' ? 0 : 1)) : trimmed,
	)
	return sentence ? clipStage(sentence) : undefined
}

/** What the person can see of the model's work and words in this turn, in order. */
function drawnEntries(
	thread: ThreadState,
): Exclude<TimelineEntry, { kind: 'shortened' | 'rewind' }>[] {
	return thread.timeline.filter(
		(entry): entry is Exclude<TimelineEntry, { kind: 'shortened' | 'rewind' }> => {
			if (entry.turn !== thread.turn || isDivider(entry)) return false
			if (entry.kind === 'tool') return Boolean(thread.tools[entry.id])
			if (entry.kind === 'reasoning') return Boolean(thread.reasoning[entry.id]?.text.trim())
			const message = thread.messages[entry.index]
			return message?.role === 'assistant' && Boolean(message.text.trim())
		},
	)
}

/**
 * What the newest thing of a live turn states: a decision wait; a named cause; the newest
 * reasoning's headline; otherwise nothing. The screen no longer draws this: the live line is
 * `liveIndicator`'s, and a thought keeps its own row.
 */
export function liveStatus(thread: ThreadState): LiveStatus {
	const phase = threadPhase(thread)
	if (phase === 'idle') return {}
	if (phase === 'waiting') return { stage: { text: WAITING_FOR_YOU, source: 'waiting' } }
	// Summarising can take many seconds with nothing else to show; the note that follows holds still.
	if (thread.compaction)
		return {
			stage: {
				text: compactionText(thread.compaction),
				source: thread.compaction.state === 'running' ? 'compaction' : 'compacted',
			},
		}
	// A run held for the person's own use says so even while its action row is open.
	if (thread.activity?.phase === 'computer-paused')
		return { stage: { text: engineActivityLabel(thread) as string, source: 'waiting' } }
	if (phase === 'tools') return {}
	const activity = engineActivityLabel(thread)
	if (activity) return { stage: { text: activity, source: 'gap' } }
	const newest = drawnEntries(thread).at(-1)
	if (newest?.kind !== 'reasoning') return {}
	const segment = thread.reasoning[newest.id]
	const headline = segment ? statedStage(segment.text, segment.status === 'completed') : undefined
	if (headline)
		return { stage: { text: headline, source: 'reasoning' }, hiddenReasoningId: newest.id }
	return segment?.status === 'pending'
		? { stage: { text: 'Thinking', source: 'gap' }, hiddenReasoningId: newest.id }
		: {}
}

/** True while the newest drawn entry is a commentary message still being written. */
export function narrationBeingWritten(thread: ThreadState): number | undefined {
	if (!thread.running || thread.stopReason !== undefined) return undefined
	const newest = drawnEntries(thread).at(-1)
	if (newest?.kind !== 'message') return undefined
	const message = thread.messages[newest.index]
	return message?.phase === 'commentary' && message.status !== 'completed'
		? newest.index
		: undefined
}

/** Whether a message of the person's stands after `entry`: the model took a correction in. */
export function correctedAfter(thread: ThreadState, entry: TimelineEntry): boolean {
	for (let at = thread.timeline.length - 1; at >= 0; at--) {
		const other = thread.timeline[at]
		if (!other || other === entry) return false
		if (other.kind === 'message' && thread.messages[other.index]?.role === 'user') return true
	}
	return false
}

/**
 * The message a live turn is writing: the newest drawn thing, when that is the model's own words.
 * Once a step, a thought or a delivered message follows it, its request has to be made again, or
 * the turn ends, it is no longer being written.
 */
export function writingMessage(thread: ThreadState): { index: number; done: boolean } | undefined {
	if (!thread.running || thread.stopReason !== undefined) return undefined
	const newest = drawnEntries(thread).at(-1)
	if (newest?.kind !== 'message') return undefined
	// A call whose row is being prepared is already what comes next.
	if (thread.timeline.at(-1)?.kind === 'tool') return undefined
	// A wait for the provider holds nothing back: what arrived is read while it lasts.
	if (thread.providerWait || thread.messages[newest.index]?.cutOff) return undefined
	if (correctedAfter(thread, newest)) return undefined
	return { index: newest.index, done: thread.messages[newest.index]?.status === 'completed' }
}

/** The action a live line names. */
export interface LiveStep {
	label: string
	state: 'waiting' | 'running'
	/** A call that has returned while the agent it started works on: the reply is not held on it. */
	detached?: true
}

/**
 * The step a live turn is on, in the words the action's own row uses ("Waiting to edit session.ts",
 * "Running command"): the newest action that is waiting for an answer or running. Undefined when no
 * action is, so the line falls back to the stage.
 */
export function liveStep(thread: ThreadState, entries: TimelineEntry[]): LiveStep | undefined {
	// A request waiting for the person is the step the turn is on, whether or not its row exists yet.
	if (threadPhase(thread) === 'waiting') return { label: WAITING_FOR_YOU, state: 'waiting' }
	const entry = liveStepEntry(thread, entries)
	const presentation =
		entry?.kind === 'tool' ? toolTranscriptPresentation(thread, entry.id) : undefined
	if (
		presentation?.state === 'waiting' ||
		presentation?.state === 'running' ||
		(presentation && isRunningSubagent(presentation))
	)
		// A subagent is named by its title alone: the group's rows say the same and the header is the title.
		return {
			label:
				(presentation.kind === 'delegate' ? presentation.subagent?.title : undefined) ??
				presentation.label,
			state: presentation.state === 'waiting' ? 'waiting' : 'running',
			...(presentation.kind === 'delegate' &&
			entry?.kind === 'tool' &&
			thread.tools[entry.id]?.status !== 'pending'
				? { detached: true as const }
				: {}),
		}
	return undefined
}

/** A call that started a subagent is done at once; the agent it started may still be working. */
function isRunningSubagent(presentation: {
	kind: string
	subagent?: { verb: string }
}): boolean {
	return presentation.kind === 'delegate' && presentation.subagent?.verb === 'Running subagent'
}

/**
 * Whether the agent a call started is still working: as the engine says it is now, else as the
 * call's own receipt reads.
 */
export function subagentAtWork(
	thread: ThreadState,
	id: string,
	live: ReadonlyMap<string, { running: boolean }> | undefined,
): boolean {
	const tool = thread.tools[id]
	const presentation = toolTranscriptPresentation(thread, id)
	if (!tool || presentation?.kind !== 'delegate') return false
	const child =
		tool.childSessionId ?? (tool.facts?.kind === 'delegate' ? tool.facts.childSessionId : undefined)
	const agent = live?.get(child ? `session:${child}` : `tool:${tool.toolCallId}`)
	return agent ? agent.running : isRunningSubagent(presentation)
}

/** The action row the live header names: the newest one that is waiting or running. */
function liveStepEntry(thread: ThreadState, entries: TimelineEntry[]): TimelineEntry | undefined {
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index]
		if (entry?.kind !== 'tool' || isToolLoadEntry(thread, entry)) continue
		const presentation = toolTranscriptPresentation(thread, entry.id)
		const state = presentation?.state
		if (state === 'waiting' || state === 'running') return entry
		if (presentation && isRunningSubagent(presentation)) return entry
	}
	return undefined
}

export function turnActivityLabel(thread: ThreadState, turn: number): string {
	// The outer disclosure names the work; its live Thinking/Waiting phase is a separate status.
	if (thread.running && thread.stopReason === undefined && thread.turn === turn) return 'Working'
	const timing = thread.turns[turn]
	const reason =
		timing?.reason ??
		timing?.stopReason ??
		(turn === thread.turn ? (thread.reason ?? thread.stopReason) : undefined)
	const milliseconds = turnDurationMs(thread, turn)
	// "Worked for 0s" tells nobody anything: under a second, the label says no time at all.
	const duration =
		milliseconds === undefined || milliseconds < 1000 ? undefined : elapsedLabel(milliseconds)
	const outcome = transcriptOutcome(reason)
	// A turn a tool paused for the person (a sign-in) waits for them; its card says what to do.
	const waitsForPerson = turn === thread.turn && thread.handoff !== undefined
	const label =
		turn === thread.turn && thread.error
			? 'Work incomplete'
			: outcome === 'paused'
				? waitsForPerson
					? 'Waiting for you'
					: 'Paused'
				: outcome === 'stopped'
					? 'Stopped'
					: outcome === 'incomplete'
						? 'Work incomplete'
						: outcome === 'completed'
							? 'Worked'
							: 'Work details'
	return duration ? `${label}${label === 'Worked' ? ' for ' : ' · '}${duration}` : label
}

const entriesOf = (thread: ThreadState, turn: number): TimelineEntry[] =>
	thread.timeline.filter((entry) => entry.turn === turn)

/** How many actions a turn took: its tool calls, not the plan's own bookkeeping or the declined ones. */
export function turnStepCount(
	thread: ThreadState,
	turn: number,
	entries: readonly TimelineEntry[] = entriesOf(thread, turn),
): number {
	let steps = 0
	for (const entry of entries)
		if (
			entry.kind === 'tool' &&
			!isTaskEntry(thread, entry) &&
			!isToolLoadEntry(thread, entry) &&
			!isDecisionEntry(thread, entry) &&
			!isDeclinedByPerson(thread, entry)
		)
			steps++
	return steps
}

/** Whether the person said No to this call. A refusal by a rule carries its reason and is not one. */
function isDeclinedByPerson(thread: ThreadState, entry: TimelineEntry): boolean {
	if (entry.kind !== 'tool') return false
	const presentation = toolTranscriptPresentation(thread, entry.id)
	return presentation?.state === 'declined' && presentation.reason === undefined
}

function isDecisionEntry(thread: ThreadState, entry: TimelineEntry): boolean {
	if (entry.kind !== 'tool') return false
	const tool = thread.tools[entry.id]
	return Boolean(tool && isDecisionTool(tool))
}

/**
 * The actions among `entries` in the words of a group of steps. A declined one is named as declined;
 * one a rule refused is left to the line's "not allowed" flag, unless `refused` asks for it too.
 */
function sentenceOf(
	thread: ThreadState,
	entries: readonly TimelineEntry[],
	refused = false,
): string {
	const actions = entries.flatMap((entry) => {
		if (entry.kind !== 'tool' || isTaskEntry(thread, entry) || isToolLoadEntry(thread, entry))
			return []
		// A question or a plan has its own row outside the work; the sentence does not count it.
		if (isDecisionEntry(thread, entry)) return []
		const presentation = toolTranscriptPresentation(thread, entry.id)
		if (!presentation) return []
		if (!refused && presentation.state === 'declined' && presentation.reason !== undefined)
			return []
		return [runActionOf(presentation)]
	})
	return actions.length ? actionRunLabel(actions, false) : ''
}

/** The lines a piece of work added and removed, as its closed line writes them: a zero side is left out. */
function lineCounts(changes: { added: number; removed: number } | undefined): {
	added?: number
	removed?: number
} {
	return {
		...(changes?.added ? { added: changes.added } : {}),
		...(changes?.removed ? { removed: changes.removed } : {}),
	}
}

/**
 * The closed line of one run of steps among several: what that run did. The last run of a finished
 * turn also carries what the turn came to, when it did not simply end well (`outcome`), and how long
 * it took (`took`, for the tooltip).
 */
export function runParts(
	thread: ThreadState,
	turn: number,
	entries: readonly TimelineEntry[],
	last: boolean,
	/** Only the count of steps, not what they were. */
	terse = false,
): { text: string; added?: number; removed?: number; outcome?: string; took?: string } {
	const thought = entries.find((entry) => entry.kind === 'reasoning')
	const steps = terse ? turnStepCount(thread, turn, entries) : 0
	const text =
		(steps ? stepsLabel(steps) : '') ||
		(terse ? '' : sentenceOf(thread, entries)) ||
		sentenceOf(thread, entries, true) ||
		(thought?.kind === 'reasoning'
			? ((thread.reasoning[thought.id] && thoughtLabel(thread.reasoning[thought.id])) ?? 'Thought')
			: 'Worked')
	const parts = {
		text,
		...lineCounts(turnChanges({ timeline: [...entries], tools: thread.tools }).get(turn)),
	}
	if (!last) return parts
	const milliseconds = turnDurationMs(thread, turn)
	const took =
		milliseconds === undefined || milliseconds < 1000 ? undefined : elapsedLabel(milliseconds)
	const label = turnActivityLabel(thread, turn)
	return {
		...parts,
		...(took ? { took } : {}),
		...(/^(Worked|Work details)/.test(label) ? {} : { outcome: label }),
	}
}

const stepsLabel = (steps: number): string => `${steps} ${steps === 1 ? 'step' : 'steps'}`

/** Whether a turn ended well: not stopped, not cut off, not failed. */
export function turnCompleted(thread: ThreadState, turn: number): boolean {
	const reason =
		thread.turns[turn]?.reason ??
		thread.turns[turn]?.stopReason ??
		(turn === thread.turn ? (thread.reason ?? thread.stopReason) : undefined)
	return !(turn === thread.turn && thread.error) && transcriptOutcome(reason) === 'completed'
}

/**
 * The fold's name for a finished turn. A turn that ended well and did something is named by what
 * the work was, in the words a group of steps uses ("Searched, read a file, and 2 more"), with the
 * time after it ("... · 36s"). Anything else keeps the plain form: the outcome, the time, the count.
 * `sentence` says which of the two it is; `duration` is drawn apart, in the muted colour.
 */
export function foldParts(
	thread: ThreadState,
	turn: number,
	/** The rows the fold holds; actions drawn apart, as cards, are not counted on its line. */
	entries: readonly TimelineEntry[] = entriesOf(thread, turn),
	/** How long it took, else how many steps: not what the steps were. */
	terse = false,
): {
	text: string
	duration?: string
	took?: string
	added?: number
	removed?: number
	sentence: boolean
} {
	if (terse) {
		const label = turnActivityLabel(thread, turn)
		const steps = turnStepCount(thread, turn, entries)
		const text = label.startsWith('Worked for ')
			? label
			: !steps
				? label
				: label === 'Worked'
					? stepsLabel(steps)
					: `${label} · ${stepsLabel(steps)}`
		return { text, sentence: false }
	}
	if (turnCompleted(thread, turn)) {
		// A refused action did not happen: the flag on the line says so, the sentence does not count it.
		// A declined one did not happen either: the sentence says it was declined.
		const text = sentenceOf(thread, entries)
		if (text) {
			const milliseconds = turnDurationMs(thread, turn)
			const took =
				milliseconds === undefined || milliseconds < 1000 ? undefined : elapsedLabel(milliseconds)
			return {
				text,
				// A short turn adds a digit to every line for nothing: its time rides the tooltip, and
				// only a turn of a minute or more says it on the line.
				...(took && milliseconds !== undefined && milliseconds >= SHOWN_DURATION_MS
					? { duration: took }
					: {}),
				...(took ? { took } : {}),
				// The lines the turn added and removed, written at the end of the sentence.
				...lineCounts(turnChanges(thread).get(turn)),
				sentence: true,
			}
		}
	}
	const label = turnActivityLabel(thread, turn)
	const steps = turnStepCount(thread, turn, entries)
	const declined = entries.filter((entry) => isDeclinedByPerson(thread, entry)).length
	const count = steps ? `${steps} ${steps === 1 ? 'step' : 'steps'}` : ''
	const counted = !count
		? label
		: label.startsWith('Worked for ')
			? `${label}, ${count}`
			: `${label} · ${count}`
	return {
		text: declined ? `${counted}, ${declinedPhrase(declined)}` : counted,
		sentence: false,
	}
}

/** A turn shorter than this keeps its time in the tooltip, off the line. */
export const SHOWN_DURATION_MS = 60_000

/** The same line as one string: the accessible name of the fold and the text of its label. */
export function foldLabel(thread: ThreadState, turn: number): string {
	const { text, took } = foldParts(thread, turn)
	return took ? `${text} · ${took}` : text
}

function historyState(node: HTMLElement): string | undefined {
	return node.closest<HTMLElement>('[data-history-state]')?.dataset.historyState
}
function pendingHistory(state: string | undefined) {
	return state === 'loading' || state === 'saved'
}

function motionOptions(node: HTMLElement, kind: keyof typeof transcriptMotion) {
	const style = node.ownerDocument.defaultView?.getComputedStyle(node)
	const raw = style?.getPropertyValue?.(`--transcript-${kind}-duration`).trim() ?? ''
	const parsed = Number.parseFloat(raw)
	const duration =
		Number.isFinite(parsed) && parsed >= 0 && /(?:ms|s)$/.test(raw)
			? parsed * (raw.endsWith('ms') ? 1 : 1000)
			: transcriptMotion[kind].duration
	const easing =
		style?.getPropertyValue?.(`--transcript-${kind}-ease`).trim() || transcriptMotion[kind].easing
	return { duration, easing }
}

/**
 * A mounted history is the baseline. Only an admitted live suffix can enter, a message this window
 * sent settles once wherever it is first drawn, and a waiting message eases in once.
 */
export function createTranscriptEntryMotion(node: HTMLElement, record: SendRecord = sentMessages) {
	const view = node.ownerDocument.defaultView
	const media = reducedMotion(view)
	let previous:
		| {
				keys: string[]
				running: boolean
				turn: number
				history?: string
				enabled: boolean
		  }
		| undefined
	/** Sent messages this transcript has moved, by message id. */
	const settled = new Set<string>()
	/** What can follow a reply's words and has been drawn before. */
	const followed = new WeakSet<Element>()
	const effects = new Set<Animation>()
	const cancel = () => {
		for (const effect of effects) effect.cancel()
		effects.clear()
	}
	const reduce = () => {
		if (media?.matches) cancel()
	}
	media?.addEventListener('change', reduce)
	const run = (
		row: HTMLElement,
		frames: Keyframe[],
		options: KeyframeAnimationOptions,
		id: string,
	) => {
		const effect = row.animate(frames, options)
		effect.id = id
		effects.add(effect)
		effect.addEventListener('finish', () => effects.delete(effect), { once: true })
		return effect
	}
	return {
		update(thread: ThreadState, enabled = true) {
			const entries = thread.timeline.filter((entry) =>
				isDivider(entry)
					? true
					: entry.kind === 'message'
						? Boolean(
								thread.messages[entry.index]?.text.trim() ||
									thread.messages[entry.index]?.attachments?.length,
							)
						: entry.kind === 'reasoning'
							? Boolean(thread.reasoning[entry.id]?.text.trim())
							: Boolean(thread.tools[entry.id]),
			)
			const keys = entries.map(transcriptEntryKey)
			const history = historyState(node)
			const shown = enabled && !pendingHistory(history)
			const eligible =
				previous?.enabled &&
				shown &&
				!pendingHistory(previous.history) &&
				(thread.running || previous.running) &&
				thread.turn >= previous.turn &&
				previous.keys.every((key, index) => keys[index] === key)
			const added =
				eligible && previous ? new Set(keys.slice(previous.keys.length)) : new Set<string>()
			const followers: HTMLElement[] = []
			for (const element of node.querySelectorAll<HTMLElement>(FOLLOWERS)) {
				if (followed.has(element)) continue
				followed.add(element)
				if (eligible) followers.push(element)
			}
			previous = {
				keys,
				running: thread.running,
				turn: thread.turn,
				history,
				enabled,
			}
			if (!shown) cancel()
			if (!shown || media?.matches) return
			// The person's own words never take the fade of the model's: they pop, or they are just there.
			const own = new Set<string>()
			const now = Date.now()
			const sent: { key: string; id: string }[] = []
			// Read once, and only for an update that has something of the person's to move.
			let timing: ReturnType<typeof motionOptions> | undefined
			const pop = () => {
				timing ??= motionOptions(node, 'pop')
				return timing
			}
			for (const entry of entries) {
				if (entry.kind !== 'message') continue
				const message = thread.messages[entry.index]
				if (message?.role !== 'user') continue
				const key = transcriptEntryKey(entry)
				own.add(key)
				const id = message.messageId
				const kept = id ? record.get(id) : undefined
				if (!id || !kept || settled.has(id)) continue
				// One whose moment has passed is never looked for again.
				if (
					kept.started === undefined
						? now - kept.at > LATE_FOR_POP_MS
						: now - kept.started >= pop().duration
				)
					settled.add(id)
				else sent.push({ key, id })
			}
			for (const key of own) added.delete(key)
			const fading =
				added.size || followers.length ? [...node.querySelectorAll('[data-run-at]')] : []
			/** Starts `element` after the words above it, when they are still on their way. */
			const follow = (element: HTMLElement) => {
				if (!fading.length || !element.animate) return false
				const left = textStillFading(fading, element, now)
				if (left <= 0) return false
				run(
					element,
					followFrames,
					{ ...followTiming, delay: Math.max(0, left - FOLLOW_EARLY_MS) },
					'namzu-transcript-follow',
				)
				return true
			}
			for (const element of followers) follow(element)
			if (!added.size && !sent.length) return
			const rows = new Map<string, HTMLElement>()
			for (const row of node.querySelectorAll<HTMLElement>('[data-transcript-entry-key]'))
				rows.set(row.dataset.transcriptEntryKey ?? '', row)
			for (const { key, id } of sent) {
				const row = rows.get(key)
				const kept = record.get(id)
				if (!row?.animate || !kept) continue
				// The blank page that becomes the conversation takes the movement up where it was.
				const elapsed = kept.started === undefined ? 0 : now - kept.started
				kept.started ??= now
				settled.add(id)
				const effect = run(row, sentMessageFrames, pop(), 'namzu-transcript-sent')
				effect.currentTime = elapsed
			}
			// The first thing this turn's reply draws takes the whole reply up with it, so it happens
			// once: everything after it arrives where it stands.
			const opening = entries.find(
				(entry) =>
					!isDivider(entry) &&
					entry.turn === thread.turn &&
					!(entry.kind === 'message' && thread.messages[entry.index]?.role === 'user') &&
					rows.has(transcriptEntryKey(entry)),
			)
			if (opening && thread.running && added.has(transcriptEntryKey(opening))) {
				const reply = rows.get(transcriptEntryKey(opening))?.closest?.<HTMLElement>('.reply-column')
				if (reply?.animate)
					run(reply, replyRiseFrames, motionOptions(node, 'rise'), 'namzu-transcript-rise')
			}
			for (const key of added) {
				const row = rows.get(key)
				if (!row?.animate) continue
				// Words bring their own fade; anything else that follows words waits for them.
				if (!row.classList?.contains('message') && !row.classList?.contains('message-part'))
					if (follow(row)) continue
				run(
					row,
					[{ opacity: 0.65 }, { opacity: 1 }],
					motionOptions(node, 'entry'),
					'namzu-transcript-entry',
				)
			}
		},
		dispose() {
			cancel()
			media?.removeEventListener('change', reduce)
		},
	}
}

/** The action row of the latest turn's reply, where one is drawn with a height of its own. */
function replyFooterOf(node: HTMLElement): HTMLElement | undefined {
	const turns = node.closest('.normal-transcript')?.querySelectorAll('.transcript-turn')
	const turn = turns?.[turns.length - 1]
	// The last one: a reply a correction parted keeps the rows of its earlier parts above it.
	const footers = turn?.querySelectorAll<HTMLElement>(
		'.message.assistant:not(.turn-clock) > .message-footer, .message.assistant.reply-footer-below > .message-footer',
	)
	return footers?.[footers.length - 1]
}

/**
 * A single readable label brightens gently; phase changes never overlap old text. With `presence`
 * the node is a row of its own: it is there while the label is defined (an empty one is a row
 * without words), it appears at once, and leaving closes only the room it took. Where the reply's
 * action row appears as the row leaves, it takes that room in the same frame and nothing closes:
 * a row closing under a row already mounted moves the reply's last words down and up again.
 */
export function createTranscriptPhaseMotion(node: HTMLElement, presence = false) {
	const view = node.ownerDocument.defaultView
	const media = reducedMotion(view)
	let initialized = false
	let previous: string | undefined
	let previousHistory: string | undefined
	let previousEnabled = false
	let generation = 0
	const effects = new Set<Animation>()
	/** The reply's action row that was already there while the row last had words. */
	let footerBefore: HTMLElement | undefined
	/** Where the line's clock stood at the last drawing, from the left of the line. */
	let clockLeft: number | undefined
	/** The clock beside the words: in the row itself, or beside the label of a work line. */
	const clockOf = () =>
		(presence ? node : node.parentElement)?.querySelector<HTMLElement>(
			'.working-elapsed, .turn-activity-elapsed',
		) ?? undefined
	const opacity = (target: HTMLElement) => {
		const value = Number.parseFloat(view?.getComputedStyle(target).opacity ?? '1')
		return Number.isFinite(value) ? value : 1
	}
	const cancel = () => {
		generation++
		for (const effect of effects) effect.cancel()
		effects.clear()
	}
	const clearFrame = () => {
		for (const property of [
			'height',
			'overflow',
			'padding-top',
			'padding-bottom',
			'opacity',
			'display',
		])
			node.style.removeProperty(property)
	}
	const settle = () => {
		cancel()
		clearFrame()
		if (presence && previous === undefined) node.style.display = 'none'
	}
	const reduce = () => {
		if (media?.matches) settle()
	}
	media?.addEventListener('change', reduce)
	const animate = (
		target: HTMLElement,
		frames: Keyframe[],
		options: KeyframeAnimationOptions,
		id: string,
		onFinish?: () => void,
	) => {
		const effect = target.animate(frames, options)
		effect.id = id
		effects.add(effect)
		const ownedGeneration = generation
		effect.addEventListener(
			'finish',
			() => {
				effects.delete(effect)
				if (generation === ownedGeneration) onFinish?.()
			},
			{ once: true },
		)
		return effect
	}
	return {
		/** `live`: these are the words of work going on, which rise into place when they change. */
		update(label: string | undefined, enabled = true, live = presence) {
			const clock = live ? clockOf() : undefined
			const clockBefore = clockLeft
			clockLeft = clock?.offsetLeft
			const history = historyState(node)
			const eligible =
				initialized &&
				enabled &&
				previousEnabled &&
				!pendingHistory(history) &&
				!pendingHistory(previousHistory)
			previousEnabled = enabled
			previousHistory = history
			const footer = presence ? replyFooterOf(node) : undefined
			const takenOver = label === undefined && footer !== undefined && footer !== footerBefore
			if (label !== undefined) footerBefore = footer
			if (initialized && label === previous) {
				if (!enabled || pendingHistory(history)) settle()
				return
			}
			initialized = true
			const text = node.querySelector<HTMLElement>('.transcript-phase-text')
			const old = previous
			const fromOpacity = text && effects.size > 0 ? opacity(text) : 0.65
			previous = label
			if (presence && label === undefined) {
				const height =
					eligible && !media?.matches && !takenOver ? node.getBoundingClientRect().height : 0
				const style = height > 0 ? view?.getComputedStyle(node) : undefined
				const from = {
					height: `${height}px`,
					paddingTop: style?.paddingTop ?? '0px',
					paddingBottom: style?.paddingBottom ?? '0px',
				}
				cancel()
				clearFrame()
				if (height <= 0 || !node.animate) {
					node.style.display = 'none'
					return
				}
				const end = { height: '0px', paddingTop: '0px', paddingBottom: '0px' }
				// What it said is gone at once; only the room it held closes.
				Object.assign(node.style, { ...end, overflow: 'hidden', opacity: '0' })
				animate(
					node,
					[from, end],
					motionOptions(node, 'frame'),
					'namzu-transcript-status-frame',
					settle,
				)
				return
			}
			cancel()
			clearFrame()
			if (!eligible || media?.matches || !label || !old || !text?.animate) return
			animate(
				text,
				live
					? [
							{ opacity: 0, transform: 'translateY(3px)' },
							{ opacity: 1, transform: 'none' },
						]
					: [{ opacity: Math.max(0.65, fromOpacity) }, { opacity: 1 }],
				// A settled line's words only come back to full, as before.
				motionOptions(node, live ? 'phase' : 'entry'),
				'namzu-transcript-phase-in',
			)
			// The clock does not fade: it slides from where the old words had it.
			const moved =
				clockBefore === undefined || clockLeft === undefined ? 0 : clockBefore - clockLeft
			if (clock?.animate && moved)
				animate(
					clock,
					[{ transform: `translateX(${moved}px)` }, { transform: 'none' }],
					motionOptions(node, 'clock'),
					'namzu-transcript-clock-slide',
				)
		},
		dispose() {
			settle()
			media?.removeEventListener('change', reduce)
		},
	}
}

export function useTranscriptEntryMotion(
	ref: RefObject<HTMLDivElement | null>,
	thread: ThreadState,
	enabled: boolean,
) {
	const motion = useRef<ReturnType<typeof createTranscriptEntryMotion> | null>(null)
	useLayoutEffect(() => {
		if (!ref.current) return
		motion.current ??= createTranscriptEntryMotion(ref.current)
		motion.current.update(thread, enabled)
	})
	useLayoutEffect(
		() => () => {
			motion.current?.dispose()
			motion.current = null
		},
		[],
	)
}

export function useTranscriptPhaseMotion(
	ref: RefObject<HTMLElement | null>,
	label: string | undefined,
	enabled: boolean,
	presence = false,
	live = presence,
) {
	const motion = useRef<ReturnType<typeof createTranscriptPhaseMotion> | null>(null)
	useLayoutEffect(() => {
		if (!ref.current) return
		motion.current ??= createTranscriptPhaseMotion(ref.current, presence)
		motion.current.update(label, enabled, live)
	})
	useLayoutEffect(
		() => () => {
			motion.current?.dispose()
			motion.current = null
		},
		[],
	)
}

/**
 * How long the turn has been working, in milliseconds, leaving out the time it spent waiting for
 * the person: the clock stops when an approval opens and goes on when the last one is answered.
 */
export function turnActiveMs(thread: ThreadState, turn: number, now: number): number | undefined {
	const timing = thread.turns[turn]
	if (timing?.startedAt === undefined) return undefined
	const until = timing.waitingSince ?? now
	return Math.max(0, until - timing.startedAt - (timing.waitedMs ?? 0))
}

/**
 * How long the current step has been going, in milliseconds: the running action, else the thinking
 * in progress, else the quiet since the last thing the turn showed. Undefined while the turn waits
 * for the person, when no step is running and no time is known.
 */
export function liveStepMs(thread: ThreadState, now: number): number | undefined {
	if (!thread.running || thread.stopReason !== undefined) return undefined
	if (threadPhase(thread) === 'waiting') return undefined
	const timing = thread.turns[thread.turn]
	let began: number | undefined
	const entries = drawnEntries(thread)
	for (let index = entries.length - 1; index >= 0 && began === undefined; index--) {
		const entry = entries[index]
		if (entry?.kind !== 'tool' || isToolLoadEntry(thread, entry)) continue
		const state = toolTranscriptPresentation(thread, entry.id)?.state
		if (state === 'running') began = thread.tools[entry.id]?.startedTime?.at
	}
	if (began === undefined && thread.activity?.phase === 'model' && thread.responding) {
		const latest = entries.at(-1)
		if (latest?.kind === 'message') began = thread.messages[latest.index]?.time?.at
	}
	if (began === undefined && thread.activity?.phase !== 'preparing') began = thread.activity?.at
	if (began === undefined && thread.activeReasoningId)
		began = thread.reasoning[thread.activeReasoningId]?.startedTime?.at
	if (began === undefined) {
		// A gap: counted from the newest thing the turn finished, or from the turn's start.
		for (let index = entries.length - 1; index >= 0 && began === undefined; index--) {
			const entry = entries[index]
			if (!entry) continue
			const time =
				entry.kind === 'tool'
					? (thread.tools[entry.id]?.endedTime ?? thread.tools[entry.id]?.startedTime)
					: entry.kind === 'reasoning'
						? (thread.reasoning[entry.id]?.endedTime ?? thread.reasoning[entry.id]?.startedTime)
						: thread.messages[entry.index]?.time
			began = time?.at
		}
	}
	if (thread.activity?.phase === 'preparing' && !liveStepEntry(thread, entries))
		began = Math.max(began ?? 0, thread.activity.at)
	began ??= timing?.startedAt
	if (began === undefined) return undefined
	// A step that was open while the person decided counts from the decision.
	return Math.max(0, now - Math.max(began, timing?.resumedAt ?? 0))
}

export const LIVE_STEPS_SHOWN = 2

/**
 * The last actions of a live turn besides the one its line names, and how many came before them.
 * The screen no longer draws this tail: what the model writes between steps is in view instead.
 */
export function liveRecentSteps(
	thread: ThreadState,
	entries: TimelineEntry[],
): { shown: TimelineEntry[]; more: number } {
	const named = threadPhase(thread) === 'waiting' ? undefined : liveStepEntry(thread, entries)
	const steps = entries.filter(
		(entry) =>
			entry !== named &&
			entry.kind === 'tool' &&
			Boolean(thread.tools[entry.id]) &&
			!isTaskEntry(thread, entry) &&
			!isToolLoadEntry(thread, entry),
	)
	return {
		shown: steps.slice(-LIVE_STEPS_SHOWN),
		more: Math.max(0, steps.length - LIVE_STEPS_SHOWN),
	}
}
