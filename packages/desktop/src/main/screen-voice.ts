import { createHash, randomInt, randomUUID } from 'node:crypto'
import { macAccessibilityName } from '@namzu/computer-use'
import { panelActionWarning } from '@namzu/sdk'
import {
	COMMAND_SETTLE_MS,
	LIVE_REFUSAL_CHECKS,
	type LiveHeld,
	type LiveInputReply,
	type LiveInputRequest,
	type LiveRefusalCheck,
	type LiveTextWindow,
	type ScreenClickResult,
	type ScreenInput,
	type ScreenInputNotice,
	type ScreenInspection,
	VOICE_RESPONSE_WINDOW_MS,
	liveTextApp,
	liveWindowIds,
} from '../shared/control-bar-voice.js'
import type { ControlBarState } from '../shared/control-bar.js'
import { LiveInputNotSent } from '../shared/expected-host-answer.js'
import {
	NATIVE_SCREEN_COMMANDS,
	SCREEN_TEXT_COMMAND,
	type VoiceDraftRoute,
	draftCheckWord,
	draftInputCause,
} from '../shared/screen-command-types.js'
import type { ControlMark } from './control-ink.js'
import type { PanelChange } from './live-board.js'
import type { LiveDrawing } from './live-drawing.js'
import { type InkOp, LiveInk } from './live-ink.js'
import type { LivePictureSize } from './live-pointer-pair.js'
import {
	type DisplayPoint,
	type LiveScreenPoint,
	selectionCurrent,
	selectionLifetimeMs,
} from './live-screen-point.js'
import {
	type TextCommand,
	canReviewNavigation,
	isNamedNavigation,
	monotonicSeconds,
} from './live-screen-session.js'
import { DONE, DROPPED, LiveTyping, typedKey } from './live-typing.js'
import type { PersonUse } from './person-stretch.js'
import {
	MAX_NATIVE_WAIT_MS,
	MISAIMED,
	type NativeCommand,
	NativeKeyboard,
	UNASKABLE,
	modifierKey,
	parseNativeCommand,
} from './screen-native-commands.js'
import { screenReply } from './screen-replies.js'
import {
	type NativeReady,
	type NativeRun,
	type ScreenIntentIssue,
	type ScreenProtocolIssue,
	ScreenVoiceEvents,
	type ScreenVoiceFailure,
	type TextSkip,
	type UnknownCommandName,
	isSingleNamedSelection,
} from './screen-voice-events.js'
import {
	type LiveTargetAbout,
	keyName,
	pressLine,
	questionDetail,
} from './screen-voice-question.js'
import type { LiveIntent } from './voice-intent.js'

/** How long one flagged press waits for the person's decision. */
/** How long the answer to a skipped text command waits for the speaker to finish. */
const SKIP_HOLD_MS = 2500
/** As the bar waits for a reply to speech: a typed request with none for this long got none. */
const UNANSWERED_MS = 6_000
const MAX_HELD_SKIPS = 8
const MAX_SKIP_WAITS = 4
const MAX_OPENED_COMMANDS = 256
/** Commands this session has answered, so that none is answered twice. */
const MAX_ANSWERED_COMMANDS = 1024
const MAX_ACTIONS_PER_UTTERANCE = 16
/** Commands that place the session's pointer or act where it is. */
const POINTS: ReadonlySet<string> = new Set([
	'computer.move',
	'computer.click',
	'computer.scroll',
	'computer.drag',
])
/** What never runs while a button is held. */
const POINTER_OR_TEXT: ReadonlySet<string> = new Set(['click', 'drag', 'type', 'hotkey'])
/** The native commands that go wherever the keyboard is. */
const KEYS: ReadonlySet<string> = new Set(['type', 'press', 'hold'])
/** The native commands that press, type or scroll, none of which goes out while the person does. */
const SENDS_INPUT: ReadonlySet<string> = new Set([
	'click',
	'scroll',
	'press',
	'hotkey',
	'type',
	'drag',
])
/** A blocked action's card is not taken away by what replaces it before it was up this long. */
const BLOCKED_SHOWN_MS = 5240
/** How an input that was taken back is answered: before it went out, or after part of it. */
const TAKEN_BACK = new Set(['aborted', 'visual_stopped'])
/** The most of an action, a reason or a check's own words that the bar shows. */
const BLOCKED_TEXT = 512

/** What one line of a blocked check's explanation says, after its name. */
function explained(explanation: string | undefined, name: 'Action:' | 'Reason:') {
	const line = explanation
		?.split('\n')
		.map((part) => part.trim())
		.find((part) => part.startsWith(name))
	return line?.slice(name.length).trim() || undefined
}

/** The native commands of one packet, as the session sent them together. Once one of them does not
 * succeed, the rest do not run. */
interface NativePacket {
	/** Whether what follows may still run. It breaks, and is `outdated`, when the person used the
	 * computer or its picture no longer counted. */
	readonly run: NativeRun
	/** How many task effects had been seen when it arrived. A pointer command goes out only while that
	 * still holds. */
	readonly scene: number
	/** How many typed requests had been made when it arrived. */
	readonly typed: number
	/** Whether the service had one of them still to take then. */
	readonly untaken: boolean
	/** When it arrived, on `performance`'s clock. */
	readonly at: number
}

/** A native command's answer in the service's terms: a status and, unless it succeeded, a code. No words. */
type NativeAnswer =
	| { readonly status: 'succeeded' }
	| {
			readonly status: Exclude<ScreenClickResult['status'], 'succeeded'>
			readonly code: NonNullable<ScreenClickResult['code']>
			/** Why nothing ran, where the input itself was refused. */
			readonly output?: string
	  }

/** What ended what was planned: the person's own input, or anything else. Only the first is answered as
 * an interruption of theirs. */
/** How work ends: by the person's own input, by words they typed, or by anything else. */
type Ended = 'interrupted' | 'typed' | 'stale'

/** Whether the person ended it: what is already going out is then interrupted, not failed. */
function endedByPerson(stop: AbortSignal): boolean {
	return stop.aborted && (stop.reason === 'interrupted' || stop.reason === 'typed')
}

/** Task commands after which the service's task is over. */
const ENDS_TASK: ReadonlySet<string> = new Set(['computer.task.finish', 'computer.task.dismiss'])

/** How an input is answered that the person stopped. */
const BY_PERSON = { status: 'interrupted', code: 'user_input' } as const

/** Why the engine names the person for an input that stopped partway or never went out. */
const PERSON_CAUSES: ReadonlySet<string> = new Set([
	'input',
	'visual_input',
	'drag_input',
	'typing',
])

/** Why a held button was lifted by the engine itself. Both lift it where it went down, so nothing was
 * dropped; the first is a drag that only the speaker's own pointer can carry. */
const DRAG_LIFTED = {
	drag_system:
		'That drag became the system’s drag-and-drop, which needs the speaker’s own pointer and cannot stay held here. The button was lifted where it went down: nothing was dropped.',
	drag_cut:
		'The drag stopped partway and the button was lifted where it went down: nothing was dropped. Look at a new picture.',
} as const

function dragLifted(cause: string | undefined): string | undefined {
	return cause === 'drag_system' || cause === 'drag_cut' ? DRAG_LIFTED[cause] : undefined
}

/** What the model is told of an input that ran in part, or may have, so that it is not done again unseen. */
const MAY_HAVE_GONE_OUT =
	'It may or may not have happened: check the next picture before you do it again.'

// A late "do not send" clause can arrive as a correction before any job
// exists. Match only a restated insertion with the same two literals,
// direction and destination. Never retain an executable early command.
function draftKey(task: string, final: boolean): string | undefined {
	const match =
		/^(?:type|insert|append) ("[^"]+") (?:immediately )?(after|before) ("[^"]+") in (?:the (?:message field of|existing text in) )?([\p{L}\p{N}][\p{L}\p{N} +_-]{0,63})(?:, preserving the existing text)?\.( Do not (?:send|submit)(?: the message)?\.)?$/iu.exec(
			task,
		)
	if (!match || (final && !match[5])) return
	return createHash('sha256')
		.update(JSON.stringify(match.slice(1, 5)))
		.digest('hex')
}

/** What became of an answer held while the person spoke: held, sent once they finished, or dropped
 * unsent because a newer command replaced it or the session ended. Always recorded, never deduplicated,
 * so that a log tells a sent answer from a dropped one. */
export type HeldSkipIssue = 'skipHeld' | 'skipFlushed' | 'skipDropped'

/** Diagnostic distinctions only. No audio, identifiers or remote command data. */
export type BlockedVoiceAction =
	| 'voiceBlockedTask'
	| 'voiceBlockedSelection'
	| 'voiceBlockedDraft'
	| 'voiceBlockedClear'

export type VoiceTurnIssue =
	| ScreenIntentIssue
	| 'voiceQuestionTimeout'
	| 'voiceQuestionInterrupted'
	| 'voiceQuestionSkipped'
	| 'voiceQuestionLate'
	| 'voiceQuestionTooLarge'
	| 'voiceBoundaryExpired'
	| 'voiceTurnSpeaking'
	| 'voiceTurnEarly'
	| 'voiceTurnChanged'
	| 'voiceTurnConsumed'
	| 'voiceTurnUnbound'
	| 'voiceDraftOwner'
	| 'voiceDraftPrompt'
	| 'voiceDraftRow'
	| 'voiceDraftTarget'
	| 'voiceDraftPermissions'
	| 'voiceDraftHelper'
	| 'voiceDraftBoundary'
	| 'voiceDraftStale'
	| 'voiceDraftInvalid'
	| 'voiceDraftUnavailable'
	| 'voiceFrameWhileSpeaking'
	| 'voiceTextSkipped'
	| 'voiceTextRefused'
	| 'voiceTextInvalid'
	| 'voiceTextTyped'
	| 'voiceTextUncertain'
	/** What ended planned work without the person: a gap in the picture, another screen sent large, or
	 * the service taking a command back. */
	| 'voicePictureGap'
	| 'voiceScreenChange'
	| 'voiceServiceCancelled'
	| `voiceSafety${'Blocked' | 'Cancelled' | 'Unavailable' | 'Expired'}`
	| NativeIssue
	| VoiceDraftRoute

/** How long a clicked field gets to take the keyboard before text goes to it. */
const CLICK_FOCUS_MS = 80
/** The longest a command waits for the person to let go of their keys and buttons. */
const PERSON_RELEASE_WAIT_MS = 15_000

/** The longest the engine is waited for to say what a question is about. */
const DESCRIBE_MS = 1500
/** After a card is answered by hand, how long until the person's press has been read as theirs. */
const HAND_SETTLE_MS = 400
/** Longer than a second, the step of a countdown. */
const COUNT_STEP_MS = 1100
/** Keys that press the default button of a dialog. */
const RETURN_KEYS: ReadonlySet<string> = new Set(['return', 'enter'])

/** How a question ended: yes, no, stopped by the person, or gone because something else took its
 * place. Unanswered, it stays: it has no end of its own. */
type CardVerdict = 'yes' | 'no' | 'stopped' | 'gone'

const DECLINED =
	'The person dismissed the question: nothing was sent. Do not send it again unless they ask.'
const WITHDRAWN = 'The question was withdrawn: nothing was sent.'
const ASKED_ONCE = 'That press already waits for the person’s answer: it is not made twice.'
const ASKING = 'A question waits for the person’s answer: nothing was sent.'
const MOVED = 'What was asked about is not there any more: nothing was sent. Look at a new picture.'

/** Keys that leave the system search: what was planned after them was planned for something else. */
const SEARCH_LEAVING_KEYS: ReadonlySet<string> = new Set(['return', 'escape'])

/** What became of a native key, scroll or click: refused here before input (unsent), refused by the
 * helper before input (refused), sent, or possibly sent. A command that could not be read is invalid. */
type NativeIssue =
	| `voiceNativeText${'Unsent' | 'Refused' | 'Uncertain'}`
	| `voiceNative${'Key' | 'Hotkey' | 'Scroll' | 'Click' | 'Drag'}${'Unsent' | 'Refused' | 'Sent' | 'Uncertain'}`
	| 'voiceNativeInvalid'
	| 'voiceDrawn'
	| 'voiceDrawFailed'
	| 'voiceNativePermission'
	| 'voiceHangup'
	| 'voiceStop'
	| 'voiceEscape'
	| 'voiceEscapeStop'
	| UnknownCommandName
	| 'voiceNativeSecureInput'
	| `voiceNativeCause${'Owner' | 'App' | 'AppKeys' | 'Surface' | 'Label' | 'Input' | 'Picture' | 'Pointer' | 'Busy' | 'Terminal' | 'Stopped' | 'NoReply' | 'Other'}`
	| `voiceNativeCheck.${LiveRefusalCheck}`

/** Why a draft's field check refused, in fixed words. Each is also one of the turn's issues. */
type DraftRefusal =
	| 'voiceDraftFocusCheck'
	| 'voiceDraftPressUncertain'
	| 'voiceDraftOwner'
	| 'voiceDraftPrompt'
	| 'voiceDraftRow'
	| 'voiceDraftTarget'
	| 'voiceDraftPermissions'
	| 'voiceDraftHelper'
	| 'voiceDraftBoundary'
	| 'voiceDraftStale'
	| 'voiceDraftInvalid'
	| 'voiceDraftUnavailable'

/** Never surface a native error message, command, field value or target name in diagnostics. */
function draftIssue(error: unknown): DraftRefusal {
	const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
	switch (code) {
		// The helper's check of a terminal's command line refused the field before anything was pressed.
		case 'terminal_draft_unverified':
			return 'voiceDraftFocusCheck'
		// The press may have reached the window: nothing more goes out for this draft.
		case 'draft_press_unconfirmed':
			return 'voiceDraftPressUncertain'
		// The window at the point is another app's. Nothing was pressed, and no other window stands in.
		case 'draft_owner_mismatch':
			return 'voiceDraftOwner'
		case 'terminal_prompt_unverified':
			return 'voiceDraftPrompt'
		case 'terminal_row_mismatch':
			return 'voiceDraftRow'
		case 'target_changed':
			return 'voiceDraftTarget'
		case 'screen_capture_denied':
		case 'accessibility_denied':
			return 'voiceDraftPermissions'
		case 'helper_exited':
		case 'bad_reply':
		case 'unknown_command':
			return 'voiceDraftHelper'
		case 'draft_boundary_unverified':
			return 'voiceDraftBoundary'
		case 'bad_request':
			return 'voiceDraftInvalid'
		default:
			return 'voiceDraftUnavailable'
	}
}

/** Shared by every editor. The reason alone selects the text. */
function draftRefusal(reason: VoiceTurnIssue) {
	switch (reason) {
		case 'voiceDraftTarget':
			return 'The window changed or was covered. Nothing was typed.'
		case 'voiceDraftBoundary':
			return 'I couldn’t verify the end of the draft. Place the caret there and try again.'
		case 'voiceDraftStale':
			return 'The screen changed before review. Nothing was typed.'
		case 'voiceDraftPermissions':
			return `Check ${macAccessibilityName(process.getSystemVersion?.() ?? '')} and Screen Recording for Namzu Computer Use. Nothing was typed.`
		case 'voiceDraftHelper':
			return 'Namzu Computer Use couldn’t prepare the draft. Nothing was typed.'
		case 'voiceDraftInvalid':
			return 'Use a single line of plain message text. Nothing was typed.'
		case 'voiceDraftPressUncertain':
		case 'voiceDraftClickUncertain':
			return 'The click on the field could not be confirmed, so nothing more was sent. Nothing was typed.'
		case 'voiceDraftOwner':
			return 'That spot belongs to a different app than the one named. Nothing was typed.'
		default:
			return 'I couldn’t confirm the text field. Nothing was typed.'
	}
}

export interface DraftPermit {
	insert(signal: AbortSignal): Promise<boolean>
	close(): Promise<void>
}

export interface ClearPermit {
	characters: number
	clear(signal: AbortSignal): Promise<boolean>
	close(): Promise<void>
}

export interface DraftBoundary {
	readonly boundary: 'empty' | 'word' | 'space' | 'punctuation' | 'other'
	readonly atEnd: boolean
	readonly stamp: string
	/** The app draws this editor itself. Insert only after a person approves the exact text. */
	readonly review?: true
}

/** A field that was given the keyboard, and the window that was checked to have it. */
type FocusedDraft = DraftBoundary & {
	readonly pressed: boolean
	readonly hwnd?: number
	readonly pid?: number
}

const draftUnverified = 'I couldn’t verify the draft. Check the message before trying again.'
const draftTask = 'Type the draft in the focused text field without sending.'
const terminalApp = (app: string) => app.toLowerCase() === 'terminal'

/** Spacing is opt-in for natural language. No suffix inference, casing changes
 * or punctuation edits here. A verbatim draft never reaches this function. */
export function joinDictation(text: string, context: DraftBoundary): string | undefined {
	if (!context.atEnd || !/^[0-9a-f]{64}$/u.test(context.stamp)) return
	const words = text.trim()
	if (!words) return
	const spaced =
		/^[¿¡“«"(]*[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Nd}]/u.test(
			words,
		)
	const next =
		spaced && (context.boundary === 'word' || context.boundary === 'punctuation')
			? ` ${words}`
			: words
	return next.length <= 240 ? next : undefined
}

/** Whether the message begins a command, or brings one whole. */
function bringsCommand(raw: unknown): boolean {
	const { type, updates } = (raw ?? {}) as { type?: unknown; updates?: unknown }
	return (
		type === 'computer.commands' &&
		Array.isArray(updates) &&
		updates.some((update) => update?.op === 'begin' || update?.op === 'ready')
	)
}

// The complete launch form. Everything after "Launch" is one application name: the
// CLI presses only an icon it resolved and otherwise asks which app was meant, so a
// longer instruction in this form cannot do anything else.
function singleAppLaunch(task: string) {
	if (task.length > 72) return false
	const name =
		/^Launch ([\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ -][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*)\.$/u.exec(
			task,
		)?.[1]
	return !!name && name.length <= 64 && name.split(' ').length <= 4
}

interface Output {
	allowLiveNavigation?: boolean
	speechBoundary?(stage: 'voiceBoundaryPending' | 'voiceBoundaryQuiet' | 'voiceBoundaryDrop'): void
	liveLaunch?(): void
	liveSelection?(): void
	prepareClear?(app: string, point: LiveScreenPoint, signal: AbortSignal): Promise<ClearPermit>
	boundary?(app: string, point: LiveScreenPoint, signal: AbortSignal): Promise<DraftBoundary>
	focusDraft?(app: string, point: LiveScreenPoint, signal: AbortSignal): Promise<FocusedDraft>
	prepareDraft?(
		text: string,
		point: LiveScreenPoint,
		signal: AbortSignal,
		stamp?: string,
		literal?: true,
		/** Set only for a drawn editor outside Terminal. */
		app?: string,
	): Promise<DraftPermit>
	turnIssue?(cause: VoiceTurnIssue): void
	/** Which way a draft went and why it stopped, in fixed words. The host records each one, always. */
	draftRoute?(word: VoiceDraftRoute | DraftRefusal): void
	draftStage?(
		stage:
			| 'voiceDraftChecking'
			| 'voiceDraftReview'
			| 'voiceDraftVerified'
			| 'voiceDraftUnverified',
	): void
	blockedAction?(kind: BlockedVoiceAction): void
	clickResult?(result: ScreenClickResult): void
	/** Tells the live model that the person used the computer, once for each stretch of use. */
	inputNotice?(notice: ScreenInputNotice): void
	/** A native command that ran, or failed to, got its result: the service was answered, whether or
	 * not anything is shown. `plannedAt` is when the picture it was planned on was taken. */
	acted?(plannedAt?: number): void
	/** The service took an input the person typed, named by its event. */
	taken?(eventId: string): void
	/** The model claimed something nothing confirmed, while other work runs: what to check, which
	 * stays until the person has read it. */
	warned?(text: string): void
	/** One key or wheel input on the shared screen, outside any task. Present with Full access only. */
	liveInput?(input: LiveInputRequest, signal: AbortSignal): Promise<LiveInputReply>
	/** The held mouse button was let go without being asked for. */
	buttonUp?(): void
	/** Settles once no task or click of this session is running. */
	idle?(): Promise<void>
	answered?(eventId: string, answered: boolean): void
	/** A typed question ended before the service had taken it. */
	rejected?(eventId: string): void
	inspect?(request: ScreenInspection): void
	available(): boolean
	refresh(): void
	failed(reason: ScreenVoiceFailure, resetsAt?: number): void
	issue?(
		code:
			| ScreenProtocolIssue
			| 'screenNoTurn'
			| 'screenTaskBlocked'
			| 'screenIntent'
			| HeldSkipIssue,
	): void
	/** The host owns the permission policy. No command field can select it. */
	direct?: boolean
	dispatch?(task: string, point?: LiveScreenPoint): boolean
	working?(): boolean
	/** The speaker is writing in the bar right now: no input goes out until they are done. */
	typing?(): boolean
	targetIssue?(): string | undefined
	steer?(task: string, replace: boolean, point?: LiveScreenPoint): boolean
	locate?(at: DisplayPoint, expiresAt: number): LiveScreenPoint | undefined
	/** Shows the session's own pointer at an answered move. The person's pointer stays put. */
	hover?(at: DisplayPoint): void
	/** Turns the session's own drawn pointer, clockwise from how it normally points. */
	turnPointer?(degrees: number): void
	/** The model said its work is done, and nothing of it waits or runs. */
	workFinished?(): void
	/** Writes or draws on the shared screen. True once it shows. */
	/** `takes` is the key of the preview this drawing was shown as while its words arrived. */
	draw?(
		drawing: LiveDrawing,
		picture: LivePictureSize,
		current: () => boolean,
		takes?: string,
	): Promise<boolean>
	/** Shows a label as far as its words have come, under `key`. Without a label, takes away what is
	 * still under it. */
	preview?(
		key: string,
		label?: { readonly drawing: LiveDrawing; readonly picture: LivePictureSize },
		current?: () => boolean,
	): void
	clearDrawings?(): void
	/** Puts ink on the board. True once it is all drawn. */
	ink?(ops: readonly InkOp[], current: () => boolean): Promise<boolean>
	/** Ends the strokes still being drawn. What is on the board stays. */
	stopInk?(): void
	/** A click of the model's about to go out. Undefined where no control of a panel is; otherwise
	 * the click is not sent to what lies under it. */
	panelPress?(
		at: DisplayPoint,
		plain: boolean,
	): 'closed' | 'erased' | 'refused' | 'changed' | undefined
	/** `byPerson`: the person stopped the work or replaced it. Otherwise the service or the session
	 * interrupted it, and what was asked is still wanted. With `takenBack`, the service took those
	 * commands back, and a task that runs goes on unless one of them started it. */
	interrupt?(byPerson?: boolean, takenBack?: readonly string[]): void
	point?(x: number, y: number, current: () => boolean): boolean | Promise<boolean>
	/** Sends another shared screen large. False where there is none of this number. */
	showScreen?(number: number): Promise<boolean>
	mark?(mark: ControlMark | 'clear', current: () => boolean): boolean | Promise<boolean>
	completed(answer: string): void
}

/** What a session does with the service's own memory, where one was offered to it. */
export interface ScreenMemory {
	/** False when the `session.created` did not restore what was offered. */
	created(event: Record<string, unknown>): boolean
	/** A `memory.update`: committed and answered by the owner. */
	receive(event: Record<string, unknown>): void
	/** Whether a task command names a task the memory holds. */
	has(taskId: unknown): boolean
	/** The service ended this task, as done or as dismissed. */
	settle(taskId: unknown): void
}

/** One verified session and at most one automatic task per local microphone turn. */
export class ScreenVoice {
	private events?: ScreenVoiceEvents
	private settleConnection!: (verified: boolean) => void
	/** One handshake per peer. An SDP answer alone does not identify the live session. */
	readonly connected = new Promise<boolean>((resolve) => {
		this.settleConnection = resolve
	})
	private sessionId?: string
	private question?: { id: string; accepted: boolean; deadline: number }
	/** A typed question ended without its answer. Until the next spoken request, what comes may be
	 * its late answer, which is dropped: it never acts and is not shown after the question ended. */
	private lateQuestion = false
	private timer?: ReturnType<typeof setTimeout>
	private notice?: {
		view: ControlBarState
		timer: ReturnType<typeof setTimeout>
		kept?: true
	}
	private proposal?: {
		id: string
		/** The text command it came from, answered when it runs or goes away. */
		command?: TextCommand
		task: string
		point?: LiveScreenPoint
		/** Places a fresh point for an approval that outlives the picture. */
		renew?: () => LiveScreenPoint | undefined
		/** What was there as a question with such a point went up. */
		seen?: Promise<LiveTargetAbout | undefined>
		/** How often they had used the computer when a question about a send, a delete or a payment
		 * went up. */
		personActs?: number
		/** A key or click of the model's own that waits for the answer, told how it ended. */
		settle?: (verdict: CardVerdict) => void
		/** Where the press it asks about goes, for one that sends, deletes or pays. */
		places?: readonly DisplayPoint[]
	}
	private draft?: {
		id: string
		/** The text command it came from, answered once the draft ends. */
		command?: TextCommand
		controller: AbortController
		expires: number
		permit?: DraftPermit | ClearPermit
		/** Allowed and being written: speech or a new command of the model's does not cut it off. */
		applying?: boolean
		/** The field a question about clearing it is about. */
		places?: readonly LiveScreenPoint[]
	}
	private settledStart?: ScreenVoice['selectionStart']
	private selectionDeadline = 0
	private pictureRevision = 0
	private drawingRevision = 0
	private closed = false
	private reviewAfterTimeout = false
	/** A spoken request got no reply. */
	private unanswered = false
	/** When the last typed request went out, until something planned after it came back. */
	private typedAt?: number
	/** How many typed requests have been made. */
	private typedRequests = 0
	/** The typed requests the service has not said it took. */
	private readonly untaken = new Set<string>()
	/** Commands that had begun when the service took typed words: an end among them was not planned on
	 * those. */
	private readonly overtaken = new Set<string>()
	/** When the last input of the model's went out, on `performance`'s clock, less the time it has
	 * already had a sleep cover. A request or what ends the work starts over. */
	private inputAt?: number
	/** When it last started over: what went out before does not count. */
	private inputSince = 0
	private lastTurn = 0
	/** When the person's own input was last read, on `performance`'s clock. */
	personAt = 0
	/** The utterance whose action ran, while nothing has retired it since. */
	private actedTurn = 0
	/** The intents that ran on it, so a repeat of one of them is not run again, and the command that
	 * ran each. */
	private readonly actedKeys = new Map<string, string | undefined>()
	/** The utterance reopened for a new command, and the intent an action now runs for. */
	private reopenedTurn = 0
	private presentKey?: string
	private currentTurn = 0
	private startedTurn = 0
	private speaking = 0
	private beganSpeaking = 0
	private liveSpeech = 0
	private launchTurn = 0
	private startedLive = false
	private localPicture?: LivePictureSize
	private trailingTurn = 0
	private selectionStart?: {
		turn: number
		picture: LivePictureSize
		revision: number
		afterDrop: boolean
	}
	private pendingEdit?: { turn: number; key: string; until: number }
	private pendingBoundary?: {
		turn: number
		value: Extract<LiveIntent, { kind: 'task' | 'draft' }>
		picture?: LivePictureSize
		point?: LiveScreenPoint
		until: number
		timer: ReturnType<typeof setTimeout>
		/** The text command it came from, answered if it never runs. */
		commandId?: string
		/** The intent as the session sent it, so a repeat of it is not run again. */
		key?: string
	}
	private last?: { at: number; text: string; turn: number }
	private readonly keyboard = new NativeKeyboard()
	/** The text command whose intent is being published, then presented. */
	private publishing?: string
	private answering?: string
	/** Whether something took over answering the command being presented. */
	private claimed = false
	/** The command of the proposal just approved, for whoever runs it. */
	private approved?: TextCommand
	/** An input of the command being answered already went out. */
	private answeringSent = false
	/** Text commands whose answer waits for the person to finish speaking, and how each is answered. */
	private heldSkips: { id: string; answer: TextSkip }[] = []
	/** Clicks that wait for the command that names them, by that command, until whoever runs them has
	 * them. */
	private readonly unrunClicks = new Map<string, string>()
	/** How each answered command ended, where that is known. */
	private readonly answeredCommands = new Map<string, ScreenClickResult['status'] | undefined>()
	/** Commands that repeat one still running, by the id of the one that runs. */
	private readonly duplicates = new Map<string, string>()
	/** Native commands waiting for their turn, in order, each with what it does, and those of them the
	 * service has cancelled. */
	private readonly queuedNative = new Map<string, 'type' | 'pause' | 'other'>()
	/** The command whose turn it is types words, or only pauses. */
	private running?: 'type' | 'pause'
	/** The open safety check holds the words to be typed: they go on if it allows them. */
	private typingHeld = false
	/** Takes back the piece of words that is going out. */
	private pieceOut?: AbortController
	private readonly checkWaiters = new Set<() => void>()
	/** What a safety check blocked, until the person approves or dismisses it or it is replaced. */
	private block?: {
		readonly id: string
		readonly action?: string
		readonly reason?: string
		/** On `performance`'s clock. */
		readonly shownAt: number
		/** The id their approval goes out under, while it is on its way. */
		sent?: string
		/** A newer block came: this one is no longer to be approved. */
		older?: true
		/** What that one blocked, shown once this one has been up long enough. */
		next?: { readonly action?: string; readonly reason?: string }
		/** Set once something has replaced it, while it has not been up long enough to go. */
		leaving?: ReturnType<typeof setTimeout>
	}
	private readonly cancelledNative = new Set<string>()
	/** Counts the effects seen of what the host ran, after which an earlier point says nothing. */
	private sceneRevision = 0
	/** The commands whose label is shown while its words arrive. */
	private readonly previews = new Set<string>()
	/** Labels that were still arriving when the person closed the panel they are on. */
	private readonly closedLabels = new Set<string>()
	/** Where the pen, highlighter and eraser are. */
	private readonly ink = new LiveInk()
	/** Native commands whose turn has come and is not over. */
	private nativeRunning = 0
	/** What the person did with the drawings, told with the next result. */
	private drawingNotes: string[] = []
	/** Commands that have already reopened the utterance they came with. */
	private openedCommands = new Set<string>()
	private skipTimer?: ReturnType<typeof setTimeout>
	private nativeChain: Promise<void> = Promise.resolve()
	/** Moves on at every interruption, so a queued native command never runs after one. */
	private nativeEpoch = 0
	/** From the person's first key, button or wheel input of a stretch until they leave the computer. */
	private personUsing = false
	/** Commands that wait for the person to be done, and whether their input is read at all. */
	private readonly releaseWaiters = new Set<() => void>()
	private personIsRead = false
	/** The last command whose shortcut was sent, or may have been. */
	private shortcutSent: string | undefined
	/** The command at hand was kept back for the person's own input, and that was waited out. */
	private waitedOut = false
	/** The key, hold, scroll or text just executed was held back only for the shortcut before it. */
	private floorSkipped = false
	/** The last shortcut to another desktop that surely did not change it. */
	private shortcutStayed?: string
	/** The key, hold or text just executed was held back only for a task that did not run. */
	private missSkipped = false
	/** When the last live click went out, in milliseconds of `performance.now`. */
	private clickedAt = Number.NEGATIVE_INFINITY
	/** Set from the moment a shortcut of the model's opened the system search, while what it types is meant
	 * for that search. `lostAt`: when input for it was first refused, the search no longer having the
	 * keyboard. */
	private search: { lostAt?: number; stopped?: boolean } | undefined
	/** Aborted when the reply its native commands belong to is interrupted. */
	private nativeEpochStop = new AbortController()
	private readonly nativeStop = new AbortController()
	/** Names what the helper holds down for this session, while anything is down or on its way there.
	 * It is renewed with each reading of the Escape key; the helper lets go of what is not. */
	private lease?: number
	/** The epoch in which what is held under `lease` first went down. */
	private leaseEpoch = 0
	/** When what was planned had last been ended as it went down. */
	private leaseFloor = 0
	/** Something held under `lease` is known to be of after that. */
	private leaseNewer = false
	/** The mouse button held, by the events layer's number of the drag it began. */
	private button?: { readonly drag: number }
	/** The drag whose press or move did not succeed, until its release. */
	private refusedDrag?: number
	/** A release under way, which the next input waits for. */
	private releasing?: Promise<LetGo>
	/** A lease whose release is not known to have happened. Nothing else goes out while there is one. */
	private unreleased?: number
	/** The lease of a drop that is asked for and not yet answered. */
	private dropping?: number
	/** Why the engine lifted the held button on its own, for the release that follows to say. */
	private liftedDrag?: string
	/** Something held was let go without being asked for, which the next release asked for says. */
	private lost = false
	/** What was let go was let go for the person's own input. */
	private lostToPerson = false
	/** The lease whose release found that the person's input had already let it go. */
	private takenLease?: number
	/** The command whose words are going out. A new request and a task both leave them to finish. */
	private typingOut?: string
	/** When the card that stands went up: the newest microphone turn then, and the time. */
	private asked?: { readonly turn: number; readonly at: number }
	/** How often what was planned was dropped: a stop, or the service or the session taking it back. */
	private drops = 0
	/** How often the person was seen to start using the computer. */
	private personActs = 0
	/** The key or click whose question stands, and commands that ask for the same while it does. */
	private askedPress?: string
	/** The pointer was moved since, so a click is no longer at the same place. */
	private movedSinceAsked = false
	/** Where the click that is asked about goes. */
	private askedSpot?: DisplayPoint
	private readonly repeats = new Map<string, string>()
	/** The epoch of a held key that was allowed by hand: what came with it lets it go. */
	private allowedByHand?: number
	/** Who waits for those words to be out. */
	private textWaiters: (() => void)[] = []
	/** The command whose words were going out when a new request was heard: nothing follows it. */
	private spared?: string
	/** How often the person stopped the work: by Escape, Stop, their words or what they typed. */
	private personStops = 0
	voiceNote?: ControlBarState['voiceNote']
	view?: ControlBarState
	constructor(private readonly host: Output) {}
	/** The places the question on the bar is about, in thousandths of the whole picture, while it is
	 * on the bar. */
	get asking(): readonly (DisplayPoint | LiveScreenPoint)[] | undefined {
		const id = this.view?.approval?.id
		const card =
			id === this.proposal?.id ? this.proposal : id === this.draft?.id ? this.draft : undefined
		return id ? card?.places : undefined
	}
	/** A command, a click, typing or an offer of this session is still under way. */
	get unfinished() {
		return (
			(!!this.events && !this.events.idle) ||
			this.queuedNative.size > 0 ||
			this.nativeRunning > 0 ||
			!!this.button ||
			!!this.pendingBoundary ||
			!!this.question ||
			!!this.proposal ||
			!!this.draft ||
			!!this.view?.running
		)
	}

	get signaled() {
		return !!this.events && !this.closed
	}
	/** Whether the service is checking an action of this session, for the bar to say so. */
	/** Whether the service's own words allow or forbid a new session after this one. */
	get outcome() {
		return this.events?.outcome
	}

	/** Set when the session ended for the history it was offered or holds. */
	get history() {
		return this.events?.history
	}

	get checking() {
		return !this.closed && !!this.events?.checking
	}

	/** The card of the action a safety check blocked. */
	get blocked(): ControlBarState['blocked'] {
		const block = this.closed ? undefined : this.block
		if (!block) return undefined
		const { id, action, reason, older } = block
		return {
			id,
			title: action ? `Blocked: ${action}` : 'A safety check blocked an action',
			...(reason ? { reason } : {}),
			// Without the action there is nothing an approval could name.
			...(action && !older ? { approvable: true as const } : {}),
		}
	}

	/** The person allows what was blocked, from its card: one typed request that names it goes to the
	 * model, which decides what to do. Nothing is pressed or typed for it here. */
	approve(id: string): ScreenInput | undefined {
		const block = this.block
		if (!block?.action || block.id !== id || block.sent || block.older) return
		const request = this.type(
			`Yes, I allow this action: “${block.action}”.`,
			`guardian-${randomUUID()}`,
		)
		if (!request) return
		block.sent = request.eventId
		return { ...request, approval: true }
	}

	/** The card was dismissed, or says whether its approval left. One that did not may be given again. */
	blockedAnswered(id: string, outcome: 'dismissed' | 'sent' | 'unsent') {
		const block = this.block
		if (block?.id !== id) return
		if (outcome !== 'unsent') return this.dropBlocked()
		block.sent = undefined
	}

	/** A task changed its state. */
	taskChanged() {
		this.retireBlocked()
	}

	private showBlocked(explanation: string | undefined): boolean {
		const said = explained(explanation, 'Action:')
		const why = explained(explanation, 'Reason:')
		// An approval names the whole action: one too long to show is not offered for it.
		const action = said && [...said].length <= BLOCKED_TEXT ? said : undefined
		const reason =
			why && [...why].length > BLOCKED_TEXT ? `${[...why].slice(0, BLOCKED_TEXT).join('')}…` : why
		if (!action && !reason) return false
		const card = this.block
		if (card && performance.now() < card.shownAt + BLOCKED_SHOWN_MS) {
			// The one showing keeps its time, no longer to be approved. The newer one follows it.
			card.older = true
			card.next = { action, reason }
			this.leaveBlocked()
		} else {
			clearTimeout(card?.leaving)
			this.putBlocked({ action, reason })
		}
		return true
	}

	private putBlocked(said: { readonly action?: string; readonly reason?: string }) {
		this.block = { id: `voice-blocked:${randomUUID()}`, ...said, shownAt: performance.now() }
	}

	/** A new request or a change of task replaces the card, once it has been up long enough to read,
	 * and what waits behind it. */
	private retireBlocked() {
		if (!this.block) return
		this.block.next = undefined
		this.leaveBlocked()
	}

	private leaveBlocked() {
		const block = this.block
		if (!block || block.leaving) return
		const left = block.shownAt + BLOCKED_SHOWN_MS - performance.now()
		if (left <= 0) return this.dropBlocked()
		block.leaving = setTimeout(() => {
			if (this.block === block) this.dropBlocked()
		}, left)
	}

	private dropBlocked() {
		const block = this.block
		if (!block) return
		clearTimeout(block.leaving)
		this.block = undefined
		if (block.next) this.putBlocked(block.next)
		this.host.refresh()
	}
	/** The text command whose action starts now, so the host can answer it with that action's result. */
	get answeringCommand(): TextCommand | undefined {
		return this.answering && this.sessionId && !this.closed
			? {
					sessionId: this.sessionId,
					commandId: this.answering,
					...(this.answeringSent ? { inputSent: true as const } : {}),
				}
			: undefined
	}

	/** The microphone turn of the request whose action is being taken. */
	get takenTurn(): number {
		return this.lastTurn
	}

	get begunAt(): number | undefined {
		return this.events?.begunAt
	}

	get automaticActions() {
		return !!this.host.direct && !this.reviewAfterTimeout && !this.closed
	}
	attach(id: string, memory?: ScreenMemory) {
		if (this.closed || this.events) throw new Error('Voice session changed.')
		this.sessionId = id
		this.timer = setTimeout(() => {
			this.events?.stalled()
			this.fail('handshake')
		}, 12000)
		this.events = new ScreenVoiceEvents({
			id,
			questionPending: () => !!this.question,
			// Only the open question, not the session.
			questionTooLarge: (eventId) => {
				if (this.question?.id !== eventId) return false
				// Turned down, so it is not one still to be taken.
				this.untaken.delete(eventId)
				this.endQuestion('voiceQuestionTooLarge')
				return true
			},
			connected: () => {
				clearTimeout(this.timer)
				this.settleConnection(true)
			},
			accepted: (eventId) => {
				this.taken(eventId)
				this.host.taken?.(eventId)
				if (this.question?.id !== eventId || this.question.accepted) return
				// An older partial can race admission. Drain it without letting it
				// answer this question or execute when the ready packet arrives.
				this.events?.discardActive()
				this.question.accepted = true
			},
			issue: (code) => this.host.issue?.(code),
			inspect: (request) => this.host.inspect?.(request),
			...(memory
				? {
						memory: (event) => memory.receive(event),
						created: (event) => memory.created(event),
					}
				: {}),
			...(this.host.clickResult
				? {
						...(this.host.direct && this.host.liveInput ? { clicks: true } : {}),
						native: (commands, run) => this.runNative(commands, run),
						paired: (commandId, clickId) => this.unrunClicks.set(commandId, clickId),
						preview: (id, label) => this.showPreview(id, label),
						inkPreview: (id, ink) => this.showInk(id, ink),
						// In its place among the native commands, as the session sent them.
						dragEnded: (drag, run) => {
							this.nativeChain = this.nativeChain
								.then(async () => {
									if (this.button?.drag !== drag) return
									// Nothing is dropped: what comes after it was planned on the drop.
									if (run) run.broken = true
									await this.letGo()
								})
								.catch(() => {})
						},
						publishing: (id) => {
							this.publishing = id
						},
						skipped: (ids, answer) => {
							for (const id of ids) this.skipCommand(id, answer)
						},
						task: (commandId, taskId, type) => {
							const known = memory?.has(taskId) === true
							if (known && ENDS_TASK.has(type)) memory?.settle(taskId)
							this.answerTask(commandId, known)
						},
					}
				: {}),
			failed: (reason, resetsAt) => this.fail(reason, resetsAt),
			holdTyping: (arriving) => this.holdTyping(arriving),
			checking: () => {
				// While the service checks an action, nothing runs and nothing stays down.
				if (this.events?.checking) {
					if (!this.keyboard.empty || this.button) this.lost = true
					// Words under way, or next, wait the check out. Everything else ends.
					if (!this.typingHeld) this.endNativeEpoch('stale')
					else {
						this.pieceOut?.abort()
						this.ink.reset()
						this.host.stopInk?.()
					}
					// One that is over again before an approved press goes out has ended it too.
					this.drops++
				} else for (const done of [...this.checkWaiters]) done()
				// Nor does a question stand, which a yes would answer while the check runs.
				if (this.cardStanding() || this.draft?.applying) return this.clearPresentation()
				this.host.refresh()
			},
			cancelled: (id) => {
				// One that still waits for its turn is left out of it, and nothing else stops.
				if (this.queuedNative.has(id)) {
					this.cancelledNative.add(id)
					return false
				}
				// A held answer of a command that never ran is all there is to withdraw.
				const held = this.heldSkips.findIndex((skip) => skip.id === id)
				if (held >= 0) this.heldSkips.splice(held, 1)
				return held < 0 && !this.answeredCommands.has(id)
			},
			reviewEnded: (outcome, explanation) => {
				// What waited for the check does not go out: it did not allow.
				if (this.typingHeld) {
					this.typingHeld = false
					this.endNativeEpoch('stale')
				}
				const issue = `voiceSafety${outcome[0]?.toUpperCase()}${outcome.slice(1)}` as VoiceTurnIssue
				this.host.turnIssue?.(issue)
				// Only a block is news to the person; the other endings stop nothing they asked for twice.
				if (outcome !== 'blocked') return
				// A block that says what it was has its card; the others their one line.
				if (this.showBlocked(explanation)) return this.host.refresh()
				if (this.block) {
					this.block.older = true
					this.retireBlocked()
					this.host.refresh()
				}
				if (this.question || !this.host.available()) return
				const words = explanation && [...explanation].length <= BLOCKED_TEXT
				this.showRejection(issue, words ? explanation : undefined)
				this.host.refresh()
			},
			interrupted: (takenBack) => {
				this.host.turnIssue?.('voiceServiceCancelled')
				this.interrupted('stale', takenBack)
			},
			unknownCommand: (name) => this.host.turnIssue?.(name),
			unrecognized: (cause) => {
				this.host.turnIssue?.(cause)
				if (cause === 'voiceIntentFrame' && this.speaking)
					this.host.turnIssue?.('voiceFrameWhileSpeaking')
				if (this.question) return this.finishQuestion()
				// The rejected selection belongs to the old turn. Do not show a
				// repeat prompt over, or consume, the speaker's new request.
				const expired = cause === 'voiceIntentPartial' || cause === 'voiceIntentPointerTimeout'
				if (expired && this.selectionStart)
					this.lastTurn = Math.max(this.lastTurn, this.selectionStart.turn)
				this.selectionStart = undefined
				if ((expired || this.startedTurn > 0) && this.currentTurn > this.startedTurn) {
					this.pendingEdit = undefined
					this.beganSpeaking = 0
					this.lastTurn = Math.max(this.lastTurn, this.startedTurn)
					return
				}
				this.host.issue?.('screenIntent')
				// A question that stands is not lost to something the model said that could not be read.
				if (this.cardStanding()) return this.host.refresh()
				this.consumeTurn()
				this.reset()
				this.last = undefined
				// No local turn is bound to it: a request to repeat, once the person has finished speaking.
				if (!this.speaking && this.host.available() && !this.host.working?.())
					this.showRejection(cause === 'voiceIntentTurn' ? 'voiceTurnUnbound' : cause)
				this.host.refresh()
			},
			invalidate: () => {
				// What a blocked check says of itself stays for its time: the model's next command
				// often follows at once.
				if (this.notice && !this.notice.kept && this.view === this.notice.view) {
					this.clearNotice()
					this.view = undefined
					this.host.refresh()
				}
				this.beganSpeaking = this.speaking
				const canStart =
					this.host.allowLiveNavigation &&
					this.automaticActions &&
					!this.proposal &&
					!this.draft &&
					!this.question &&
					!this.pendingEdit &&
					!this.host.working?.() &&
					this.host.available()
				this.launchTurn = canStart ? this.liveSpeech || this.trailingTurn : 0
				this.startedLive = !!this.liveSpeech && !this.trailingTurn
				const turn = this.currentTurn || this.liveSpeech || this.trailingTurn
				this.selectionStart =
					canStart && this.localPicture && turn > this.lastTurn
						? {
								turn,
								picture: this.localPicture,
								revision: this.pictureRevision,
								afterDrop: this.trailingTurn === turn,
							}
						: undefined
				// Speech that starts later does not withdraw a command begun on a finished utterance.
				this.settledStart = this.currentTurn ? this.selectionStart : undefined
				this.selectionDeadline = performance.now() + selectionLifetimeMs
				// An old partial command cannot attach itself to the next utterance.
				this.startedTurn = this.host.available() || this.host.working?.() ? this.currentTurn : 0
				// A question that stands stays: only what takes its place, or ends the work, removes it.
				if ((this.proposal || this.draft) && !this.cardStanding() && !this.draft?.applying)
					this.clearPresentation()
			},
			result: (value, clickId) => {
				this.answering = this.publishing
				this.publishing = undefined
				// The model already sent a newer action, so a held answer would only invite a repeat.
				if (value.kind !== 'reply' && value.kind !== 'clarify') this.supersedeHeldSkips()
				try {
					this.presented(() => this.present(value, clickId))
				} finally {
					this.answering = undefined
				}
			},
		})
	}
	private clearNotice() {
		if (this.notice) clearTimeout(this.notice.timer)
		this.notice = undefined
	}
	private rejectTurn(priorTurn: number, kind: BlockedVoiceAction) {
		let cause: VoiceTurnIssue
		if (this.speaking) cause = 'voiceTurnSpeaking'
		else if (this.beganSpeaking && this.beganSpeaking === this.currentTurn) cause = 'voiceTurnEarly'
		else if (this.startedTurn && this.currentTurn && this.startedTurn !== this.currentTurn)
			cause = 'voiceTurnChanged'
		else if (this.currentTurn && this.currentTurn <= priorTurn) cause = 'voiceTurnConsumed'
		else cause = 'voiceTurnUnbound'
		this.host.turnIssue?.(cause)
		// An utterance already acted on is not asked for again.
		if (cause !== 'voiceTurnConsumed') this.skipCommand(this.answering)
		this.host.blockedAction?.(kind)
		this.host.issue?.('screenNoTurn')
		if (!this.host.available() || this.host.working?.()) return
		// An in-progress or already spent utterance is not a new user
		// request. Keep these drops in diagnostics, never queue them or
		// cover the answer with a retry prompt while input is still live.
		if (
			this.speaking ||
			cause === 'voiceTurnConsumed' ||
			(kind === 'voiceBlockedSelection' && !this.currentTurn)
		)
			return
		this.last = undefined
		this.showRejection(cause)
		this.host.refresh()
	}
	/** Only the service's safety check is news to the person. Every other command that does not run is
	 * answered to the model and recorded, and the bar says nothing of it. */
	private showRejection(cause: VoiceTurnIssue, explanation?: string) {
		if (cause !== 'voiceSafetyBlocked') return
		const said = 'A safety check stopped that action. Nothing ran. Still listening.'
		const view = {
			running: false,
			// The service's own words stay apart from the app's, as plain text.
			error: explanation ? `${said}\nThe check said:\n${explanation}` : said,
		}
		this.clearNotice()
		this.view = view
		this.notice = {
			view,
			...(explanation ? { kept: true as const } : {}),
			timer: setTimeout(
				() => {
					if (this.notice?.view !== view) return
					this.notice = undefined
					if (this.closed || this.view !== view) return
					this.view = undefined
					this.host.refresh()
				},
				explanation ? 12_000 : 3200,
			),
		}
	}
	private questionTimeout() {
		this.endQuestion('voiceQuestionTimeout')
	}
	/** Ends only the typed question, not the session, as for a slow or interrupted answer. */
	private endQuestion(
		issue:
			| 'voiceQuestionTimeout'
			| 'voiceQuestionInterrupted'
			| 'voiceQuestionSkipped'
			| 'voiceQuestionTooLarge',
	) {
		const question = this.question
		if (!question) return
		this.host.turnIssue?.(issue)
		clearTimeout(this.timer)
		this.question = undefined
		this.lateQuestion = true
		this.consumeTurn()
		this.startedTurn = 0
		this.view =
			this.host.available() && issue !== 'voiceQuestionSkipped'
				? {
						running: false,
						error:
							issue === 'voiceQuestionTooLarge'
								? 'That question was too long for the voice session. Ask it in fewer words.'
								: 'No answer received. No action was taken.',
					}
				: undefined
		this.host.refresh()
		if (question.accepted) this.host.answered?.(question.id, false)
		else this.host.rejected?.(question.id)
	}
	/** The acknowledgement identifies the input, not any later action. Keep this
	 * turn read-only even if a microphone turn overlaps the reply. */
	ask(text: string): ScreenInput | undefined {
		if (
			this.closed ||
			!this.sessionId ||
			!this.events?.idle ||
			this.question ||
			this.proposal ||
			this.draft ||
			!this.host.available() ||
			this.host.working?.() ||
			this.host.targetIssue?.()
		)
			return
		this.drawingRevision++
		this.consumeTurn()
		this.startedTurn = 0
		this.last = undefined
		const eventId = randomUUID()
		this.actedTurn = 0
		this.question = { id: eventId, accepted: false, deadline: performance.now() + 15000 }
		this.events?.requestUnderWay()
		this.view = { running: true, step: 'Reading the screen…' }
		this.timer = setTimeout(() => this.questionTimeout(), 15000)
		this.host.refresh()
		this.untaken.add(eventId)
		this.retireBlocked()
		return { sessionId: this.sessionId, eventId, text }
	}

	/** Words the person typed for the live work. They go on as speech does, so what the model
	 * planned before them and has not sent does not run; work of a task it started goes on, for the
	 * model to change or stop. */
	type(text: string, approval?: string): ScreenInput | undefined {
		if (
			this.closed ||
			!this.sessionId ||
			!this.events ||
			this.question ||
			// While a task of this session works, speech still reaches it, and so do typed words.
			!(this.host.available() || this.host.working?.()) ||
			this.host.targetIssue?.()
		)
			return
		if (
			!this.events.idle ||
			this.queuedNative.size ||
			// Words going out alone: what is left of them, a Return included, has not been sent.
			this.nativeRunning ||
			this.button ||
			this.pendingBoundary ||
			this.heldSkips.length
		) {
			this.personStops++
			// What was planned and has not started is answered as stale: their words did not stop it.
			this.events.interrupt()
			this.dropUnsent('typed')
			this.events.endPreview()
		}
		// A card of what was asked before is no longer what the person wants.
		if (this.proposal || this.draft) this.clearPresentation()
		this.lateQuestion = false
		// The keys that typed this are not a use of the computer the model has to hear of.
		this.personUsing = false
		// A press that was allowed and is not handed over yet is of what was asked before.
		this.drops++
		this.requestBegan()
		this.typedAt = Date.now()
		this.typedRequests++
		const eventId = approval ?? randomUUID()
		this.untaken.add(eventId)
		// Their approval is of the card: it goes once that has left.
		if (!approval) this.retireBlocked()
		return { sessionId: this.sessionId, eventId, text }
	}

	private taken(eventId: string) {
		if (!this.untaken.delete(eventId)) return
		const arriving = this.events?.arrivingId
		if (arriving) this.overtaken.add(arriving)
	}

	/** Typed words that never left the bar are not waited for. */
	unsent(eventId: string) {
		this.untaken.delete(eventId)
	}

	private inputStartsOver() {
		this.inputAt = undefined
		this.inputSince = performance.now()
	}

	/** An input handed over at `sent` has gone out, or may have. */
	private inputWent(sent: number) {
		if (sent >= this.inputSince) this.inputAt = performance.now()
	}

	/** Whether the words going out, or next to, or still arriving with nothing but pauses ahead of
	 * them, wait out a safety check instead of ending with it. Only where nothing else is under way
	 * and nothing is held down, asked about or in the person's hands. */
	private holdTyping(arriving: boolean): boolean {
		const queued = [...this.queuedNative.values()].find((does) => does !== 'pause')
		const next = queued ? queued === 'type' : arriving
		this.typingHeld =
			!!this.host.direct &&
			!!this.host.liveInput &&
			this.keyboard.empty &&
			!this.button &&
			!this.personUsing &&
			!this.cardStanding() &&
			!this.draft &&
			(this.running === 'type' || ((!this.nativeRunning || this.running === 'pause') && next))
		return this.typingHeld
	}

	/** Waits while a safety check is open, or until `signal` ends. */
	private async checkOver(signal: AbortSignal): Promise<void> {
		while (this.events?.checking && !signal.aborted)
			await new Promise<void>((resolve) => {
				const done = () => {
					signal.removeEventListener('abort', done)
					this.checkWaiters.delete(done)
					resolve()
				}
				this.checkWaiters.add(done)
				signal.addEventListener('abort', done, { once: true })
			})
	}

	/** Whether the person has typed a request that what arrived then was not planned on. */
	private typedSince({ typed, untaken }: NativePacket) {
		return untaken || this.untaken.size > 0 || typed !== this.typedRequests
	}

	/** The bar heard a request and no reply to it. */
	requestUnanswered() {
		this.unanswered = true
	}

	/** The person's next request is under way: they began to speak, or their typed words were taken.
	 * Where their last request got no reply, what was planned before this one is not run against it: it
	 * is answered as stale, so the model looks again, and nothing is asked of the person. While a task
	 * runs, the microphone's level alone does not do that: any noise raises it. */
	requestBegan(heard = false) {
		this.inputStartsOver()
		const waited = this.typedAt !== undefined && Date.now() - this.typedAt >= UNANSWERED_MS
		if ((this.unanswered || waited) && !(heard && this.host.working?.())) {
			this.unanswered = false
			this.typedAt = undefined
			if (this.automaticActions) {
				this.events?.askedAgain(Date.now())
				// What waits for its turn, for a task or for a release is of the unanswered request too.
				// Words that are already going out go on, and what follows them does not.
				if (heard && this.typingOut) this.spared = this.typingOut
				else this.endNativeEpoch('stale')
			}
		}
		// From here on a command that says no picture time is for this request.
		this.events?.requestUnderWay(heard)
	}

	private raiseCard(approval: NonNullable<ControlBarState['approval']>) {
		const turn = Math.max(
			this.lastTurn,
			this.startedTurn,
			this.beganSpeaking,
			this.speaking,
			this.currentTurn,
		)
		this.asked = { turn, at: Date.now() }
		this.view = { running: true, approval }
	}

	/** The speaker has said something since the card that stands went up. */
	private heardSinceCard() {
		return !!this.asked && Math.max(this.currentTurn, this.speaking) > this.asked.turn
	}

	/** A question of this session's own is on the bar. */
	private cardStanding() {
		const id = this.view?.approval?.id
		return !!id && (id === this.proposal?.id || id === this.draft?.id)
	}

	/** Words said while a question stands, as in answer to a question about it: shown under the card,
	 * which stays. */
	private besideCard(value: Extract<LiveIntent, { kind: 'reply' | 'clarify' }>) {
		const command = this.answeringCommand
		this.replied(command && this.events?.plannedAt(command.commandId))
		const text = screenReply(value.kind === 'reply' ? value.text : value.question)
		const warning = text ? panelActionWarning(text, { observing: true }) : undefined
		this.answerCommand(command, text && !warning ? 'succeeded' : 'failed')
		if (!text || !this.view) return
		this.view = { ...this.view, voiceNote: { id: randomUUID(), text: warning ?? text } }
		this.host.refresh()
	}

	/** Reads what a press at a point, or a key without one, would reach. Undefined where it cannot be
	 * told in time. Nothing is sent. */
	private async describeTarget(
		at: { readonly x: number; readonly y: number } | undefined,
		signal: AbortSignal,
	): Promise<LiveTargetAbout | undefined> {
		const input = this.host.liveInput
		if (!input || !this.host.direct || signal.aborted) return
		const over = new AbortController()
		const read = async () => {
			const reply = await input(
				{
					kind: 'describe',
					...(at ? { x: at.x, y: at.y } : {}),
					modifiers: [],
					expiresAt: Date.now() + 4000,
				},
				AbortSignal.any([signal, over.signal]),
			)
			return reply.status === 'sent' ? reply.about : undefined
		}
		try {
			return await Promise.race([
				read().catch(() => undefined),
				pause(DESCRIBE_MS, AbortSignal.any([signal, over.signal])).then(() => undefined),
			])
		} finally {
			over.abort()
		}
	}

	/** Ends a key's or click's question with how it was answered. */
	private settleCard(verdict: CardVerdict) {
		const settle = this.proposal?.settle
		if (!this.proposal || !settle) return
		this.proposal.settle = undefined
		settle(verdict)
	}

	/**
	 * A key or a click the voice model judged to send, delete or pay waits here for the person, with a
	 * card that says what, where and why. `look` reads the same target again after the answer.
	 */
	private async askNative(
		command: AskedCommand,
		pointer: DisplayPoint | undefined,
		signal: AbortSignal,
	) {
		const stops = this.personStops
		const drops = this.drops
		const acts = this.personActs
		// What ends the epoch while the target is read ends this press before it is asked about.
		const planned = this.nativeEpochStop.signal
		const held = this.keyboard.modifiers(command.type === 'press' ? command.modifiers : [])
		const at =
			command.type === 'click' && pointer
				? this.host.locate?.(pointer, Date.now() + selectionLifetimeMs)
				: undefined
		const aimed = command.type === 'click'
		const look = () => (aimed && !at ? Promise.resolve(undefined) : this.describeTarget(at, signal))
		const about = await look()
		const gone = (): CardVerdict => (this.personStops !== stops ? 'stopped' : 'gone')
		if (
			this.closed ||
			signal.aborted ||
			this.personStops !== stops ||
			this.drops !== drops ||
			planned.aborted ||
			this.events?.checking ||
			// A task began while the target was read: it has the bar.
			this.host.working?.()
		)
			return { verdict: gone(), held, about, look, at, stops, drops, acts }
		const id = `voice-proposal:${randomUUID()}`
		const key = command.type !== 'click' && 'key' in command ? command.key : undefined
		const label = command.type !== 'click' && 'label' in command ? command.label : ''
		const act =
			command.type === 'click'
				? keyName(held, command.button === 'left' ? 'click' : `${command.button} click`)
				: `${command.type === 'hold' ? 'Hold' : 'Press'} ${keyName(held, label)}`
		// Return presses the default button, whatever has the keyboard. With a key held it may not.
		const byDefault = !!key && RETURN_KEYS.has(key) && !held.length ? about?.button : undefined
		const control = byDefault ?? about?.control
		const detail = questionDetail(pressLine(act, control, command.type === 'click'), about)
		const verdict = await new Promise<CardVerdict>((resolve) => {
			this.reset()
			this.last = undefined
			this.askedPress = pressed(command)
			this.movedSinceAsked = false
			this.askedSpot = pointer
			this.proposal = {
				id,
				task: '',
				settle: (ended) => resolve(ended === 'gone' ? gone() : ended),
				...(at && pointer ? { places: [pointer] } : {}),
			}
			this.raiseCard({
				id,
				title: 'Run this task?',
				detail,
				once: false,
				provider: { allow: 'Run', keep: 'Dismiss' },
			})
			this.host.refresh()
		})
		this.askedPress = undefined
		return { verdict, held, about, look, at, stops, drops, acts }
	}

	/** Whether input of the model's would go past a standing card of a task or a draft. Only what
	 * retires the card goes on. */
	private passesCard(command: NativeCommand, id: string) {
		if (command.type !== 'hold' && !SENDS_INPUT.has(command.type)) return false
		return this.cardStanding() && !this.ofNewRequest(id)
	}

	/** The speaker said something since the card went up, and this was planned after it: by its
	 * picture, or where it names none by when it came. */
	private ofNewRequest(id: string) {
		const asked = this.asked
		return !!asked && this.heardSinceCard() && (this.events?.plannedAt(id) ?? 0) > asked.at
	}

	/** A new request retires the card: the speaker said something since it went up, and the model sends
	 * input planned on a picture from after that. New commands would otherwise wait behind a key or a
	 * click that is asked about. A move alone only points, as at what a question about the card asks of. */
	private replaceCard(commands: readonly NativeReady[]) {
		if (!this.cardStanding()) return
		const acts = commands.some(({ id, command }) => {
			const parsed = parseNativeCommand(command)
			if (!parsed || 'invalid' in parsed || !this.ofNewRequest(id)) return false
			return parsed.type === 'hold' || SENDS_INPUT.has(parsed.type)
		})
		if (acts) this.clearPresentation()
	}

	/** What the card said is there still: the same target at the same place. Numbers that keep running
	 * by themselves, as in a countdown, are the same; a number that changed once is not. */
	private async stillThere(
		asked: {
			readonly about?: LiveTargetAbout
			readonly at?: LiveScreenPoint
			look(): Promise<LiveTargetAbout | undefined>
		},
		pointer: DisplayPoint | undefined,
	) {
		if (asked.at) {
			const placed = pointer && this.host.locate?.(pointer, Date.now() + 4000)
			if (!samePlace(asked.at, placed)) return false
		}
		// Nothing was read as the question went up: where something can be read now, it cannot be told
		// to be what was asked about.
		if (!asked.about) return !(await asked.look())
		const now = await asked.look()
		if (sameTarget(asked.about, now)) return true
		if (!sameTarget(asked.about, now, counted)) return false
		await pause(COUNT_STEP_MS, this.nativeStop.signal)
		const later = await asked.look()
		return (
			!!later &&
			sameTarget(asked.about, later, counted) &&
			countingDown(asked.about, now as LiveTargetAbout, later)
		)
	}

	/** The press that answered a card by hand is the person's own use of the computer: nothing is sent
	 * until it has been read as that and is over. */
	private async handSettled(signal: AbortSignal) {
		await pause(HAND_SETTLE_MS, signal)
		if (this.personUsing) await this.personReleased(signal)
	}

	/** Settles once no words are going out. Nothing where none are. */
	textOut(): Promise<void> | undefined {
		if (!this.typingOut) return
		return new Promise((resolve) => this.textWaiters.push(resolve))
	}

	private textEnded() {
		this.typingOut = undefined
		const waiters = this.textWaiters
		this.textWaiters = []
		for (const wake of waiters) wake()
	}

	/** Something planned since the typed request went out ran, or began to: that is its reply. */
	private replied(plannedAt = Date.now()) {
		if (this.typedAt !== undefined && plannedAt >= this.typedAt) this.typedAt = undefined
		// A late reply that runs was not a lost one: a noise after it drops nothing of it.
		this.unanswered = false
	}

	/** True when the answer was taken and is shown. */
	private finishQuestion(value?: LiveIntent): boolean {
		this.consumeTurn()
		this.startedTurn = 0
		if (!this.question?.accepted) return false
		const { id } = this.question
		clearTimeout(this.timer)
		this.question = undefined
		const error = this.host.targetIssue?.()
		if (!this.host.available()) this.view = undefined
		else if (!error && (value?.kind === 'reply' || value?.kind === 'clarify'))
			this.showAnswer(value, undefined, true)
		else this.view = { running: false, error: error || 'No answer received. No action was taken.' }
		this.host.refresh()
		const shown = !!this.view?.result
		this.host.answered?.(id, shown)
		return shown
	}
	private retirePoints() {
		this.discardBoundary(true)
		this.pictureRevision++
		if (this.proposal?.point || this.draft) this.clearPresentation()
	}
	/** Invalidate queued placements before the next task can start. A verified
	 * effect leaves the video stream and an independent utterance intact. */
	effectObserved(ownClick = false) {
		if (this.closed || !this.events) return
		if (!ownClick) this.sceneRevision++
		this.events.retirePictures(ownClick)
		this.retirePoints()
	}
	/** A task did not do what it was to do, and sent nothing. Keys and words that wait behind it were
	 * planned for what it was to focus, so none of them is sent. `askedAt`: when it was asked for. */
	taskMissed(askedAt?: number) {
		if (!this.closed) this.events?.taskMissed(askedAt)
	}
	/** A task's effect: unlike the model's own input, it leaves the pointer's last place meaningless. */
	taskEffect() {
		this.events?.sceneChanged()
		this.effectObserved()
		void this.takeHolds()
	}
	/** An effect of the model's own input: what it planned on the picture before it still runs. */
	private ownEffect(ownClick = false) {
		const scene = this.sceneRevision
		this.effectObserved(ownClick)
		this.sceneRevision = scene
	}
	/** The person pressed Escape on the keyboard: nothing queued from before runs and every hold is let
	 * go, as for an interruption. Twice in quick succession the control bar also stops the session. */
	escapePressed(twice: boolean) {
		if (this.closed) return
		this.personStops++
		this.loseSearch()
		// The command still arriving is dropped, and answered as interrupted when it ends.
		this.events?.interrupt(true)
		this.events?.stopped()
		this.interrupted('interrupted')
		// A label still arriving stops being shown as it does.
		this.events?.endPreview()
		this.host.turnIssue?.(twice ? 'voiceEscapeStop' : 'voiceEscape')
	}
	/** The person pressed Stop on the bar: as for Escape, nothing from before runs. */
	stopPressed() {
		if (this.closed) return
		this.personStops++
		this.events?.stopped()
		if (this.question) {
			this.dropQueued('interrupted')
			return this.endQuestion('voiceQuestionSkipped')
		}
		this.loseSearch()
		this.events?.interrupt(true)
		this.interrupted('interrupted')
		this.events?.endPreview()
	}
	/** What the session was doing ends: nothing queued or held from before runs, and the utterance it
	 * came from is spent. */
	private interrupted(why: Ended = 'stale', takenBack?: readonly string[]) {
		if (this.question) {
			this.dropQueued(why)
			return this.endQuestion('voiceQuestionInterrupted')
		}
		this.dropUnsent(why)
		if (takenBack) this.host.interrupt?.(false, takenBack)
		else this.host.interrupt?.()
		this.clearPresentation()
	}
	/** Nothing queued or held from before goes out. Each is answered as interrupted where the person
	 * stopped it, and as stale otherwise. */
	private dropQueued(why: Ended) {
		this.drops++
		this.endNativeEpoch(why)
		this.settleCard(why === 'interrupted' ? 'stopped' : 'gone')
		// A step still waiting for the end of speech is stopped too.
		const waiting = this.pendingBoundary?.commandId
		this.discardBoundary()
		const answer = why === 'interrupted' ? 'user_input' : 'stale_context'
		this.skipCommand(waiting, answer)
		this.releaseHeld(answer, why === 'typed')
	}
	/** As {@link dropQueued}, and the utterance it came from is spent. */
	private dropUnsent(why: Ended) {
		this.dropQueued(why)
		// A NACK can arrive before quiet or without a meter reading.
		// Retire the interrupted serial even if the peer changes command IDs.
		this.lastTurn = Math.max(this.lastTurn, this.startedTurn, this.beganSpeaking, this.speaking)
		this.actedTurn = 0
		this.consumeTurn()
		this.startedTurn = 0
	}
	/** The renderer established the picture again after a gap, at this time of the machine's clock. */
	pictureSince(since: unknown) {
		if (this.closed || typeof since !== 'number' || !Number.isFinite(since)) return
		this.events?.pictureSince(since)
	}
	/** Until a picture of the current screen is measured, nothing that types or points runs. */
	awaitPicture() {
		this.events?.awaitPicture()
	}
	/** Another screen is about to be sent large, or the large one changed its shape: what was planned
	 * on the picture until now does not run, and held keys and buttons are let go. */
	screenChanging() {
		if (this.closed || !this.events) return
		this.host.turnIssue?.('voiceScreenChange')
		this.events.awaitPicture()
		this.retirePoints()
		this.endNativeEpoch('stale')
		this.selectionStart = undefined
		this.pendingEdit = undefined
	}
	/** The other screen is being sent from this time on: nothing planned before it counts. */
	screenChanged(at: number) {
		if (!this.closed) this.events?.pictureSince(at)
	}
	/** The command was answered elsewhere, as by the task or click it started. */
	noteAnswered(commandId: string, status?: ScreenClickResult['status']) {
		if (this.answeredCommands.has(commandId)) return
		this.keepAnswered(commandId, status)
		this.events?.forget(commandId)
		this.answerDuplicates(commandId, status)
	}
	private keepAnswered(commandId: string, status?: ScreenClickResult['status']) {
		if (this.answeredCommands.size >= MAX_ANSWERED_COMMANDS)
			this.answeredCommands.delete(this.answeredCommands.keys().next().value as string)
		this.answeredCommands.set(commandId, status)
	}
	/** The same action again under another command id never runs and is no work of its own: a
	 * cancellation of it stops nothing, and it ends as the command that did run ends. */
	private retireDuplicate(id: string | undefined, original: string | undefined) {
		if (!id || id === original || this.answeredCommands.has(id)) return
		this.events?.forget(id)
		if (!original) return
		this.duplicates.set(id, original)
		if (this.answeredCommands.has(original))
			this.answerDuplicates(original, this.answeredCommands.get(original))
	}
	private answerDuplicates(original: string, status?: ScreenClickResult['status']) {
		const sessionId = this.sessionId
		for (const [id, of] of this.duplicates) {
			if (of !== original) continue
			this.duplicates.delete(id)
			if (!status || !sessionId || this.closed) continue
			// Only what is sure is said of it, so that nothing asks for the action a second time.
			this.sendAnswer(
				status === 'succeeded'
					? { sessionId, commandId: id, status, timestamp: monotonicSeconds() }
					: status === 'failed'
						? { sessionId, commandId: id, status, code: 'execution_failed' }
						: status === 'skipped'
							? { sessionId, commandId: id, status, code: 'stale_context' }
							: { sessionId, commandId: id, ...BY_PERSON },
			)
		}
	}
	/** The person presses, types or scrolls. What the model planned before does not run,
	 * held keys are let go and older pictures no longer count. */
	personBegan() {
		if (this.closed || !this.events) return
		this.personUsing = true
		this.personActs++
		this.personAt = performance.now()
		this.events.personActed()
		this.loseSearch()
		this.endNativeEpoch()
	}
	/** The person may have closed the system search, or left it: only what was planned on a picture from
	 * after this moment is for what that picture shows. Anything else still goes to the search or nowhere. */
	private loseSearch() {
		if (!this.search) return
		this.search.lostAt = Date.now()
		this.search.stopped = true
	}
	/** The person's input was read. `acting`: a key or button is down, or one was a moment ago. */
	personRead(acting: boolean) {
		this.personIsRead = true
		if (acting || this.personUsing) return
		for (const done of [...this.releaseWaiters]) done()
	}
	/** Waits until the person has let go of their keys and buttons. False where that cannot be read, when
	 * `signal` ends first, or after a long hold. */
	private personReleased(signal: AbortSignal): Promise<boolean> {
		if (!this.personIsRead || signal.aborted) return Promise.resolve(false)
		return new Promise((resolve) => {
			const finish = (released: boolean) => {
				clearTimeout(timer)
				this.releaseWaiters.delete(letGo)
				signal.removeEventListener('abort', stopped)
				resolve(released)
			}
			const letGo = () => finish(true)
			const stopped = () => finish(false)
			const timer = setTimeout(stopped, PERSON_RELEASE_WAIT_MS)
			this.releaseWaiters.add(letGo)
			signal.addEventListener('abort', stopped, { once: true })
		})
	}
	/** Still going: a picture taken meanwhile no longer counts either. */
	personContinues() {
		if (this.closed || !this.events) return
		this.personAt = performance.now()
		this.events.personActed(true)
	}
	/** They are done. `use` names when the stretch began and last saw input, on the host's clock; it is
	 * absent for Escape alone, which the model hears of as the interruption it is. */
	personEnded(use?: PersonUse) {
		if (this.closed || !this.events || !this.personUsing) return
		this.personUsing = false
		this.events.personActed(true)
		this.loseSearch()
		// A typed question is read-only and waits for its answer: nothing of the model's can act.
		const sessionId = this.sessionId
		if (!use || this.question || !sessionId) return
		this.host.inputNotice?.({
			sessionId,
			// One line for each kind of input.
			nack: (use.scopes ?? [{ scope: 'all', since: use.since, latest: use.latest }])
				.map(
					({ scope, since, latest }) =>
						`NACK user-input scope=${scope} since=${since.toFixed(6)} latest=${latest.toFixed(6)}`,
				)
				.join('\n'),
			heldModifiers: this.keyboard.names(),
		})
	}
	pictureGap(id: unknown) {
		if (this.closed || !this.events || id !== this.sessionId) return false
		this.actedTurn = 0
		// An interrupted selection must not acquire a newer frame under a
		// different command ID while still using the pre-gap utterance.
		if (this.host.allowLiveNavigation && this.automaticActions)
			this.lastTurn = Math.max(
				this.lastTurn,
				this.selectionStart?.turn ?? 0,
				this.beganSpeaking,
				this.speaking,
			)
		this.selectionStart = undefined
		this.pendingEdit = undefined
		this.beganSpeaking = 0
		this.launchTurn = 0
		this.host.turnIssue?.('voicePictureGap')
		this.events.pictureGap()
		this.retirePoints()
		this.endNativeEpoch('stale')
		return true
	}
	receive(raw: unknown, microphoneTurn?: unknown, size?: LivePictureSize, reviewOnly = false) {
		// Only local metadata may narrow access. Neither a new serial nor a
		// new picture proves which utterance generated a delayed command.
		if (reviewOnly === true && !this.reviewAfterTimeout) {
			this.reviewAfterTimeout = true
			this.pendingEdit = undefined
			if (this.draft || this.proposal) this.clearPresentation()
		}
		if (this.question && performance.now() >= this.question.deadline) this.questionTimeout()
		// Each new command of the session may act once, however long the person keeps
		// talking. With Full access an utterance whose action ran reopens for a command it has not
		// seen. A command still acts only once: the event stream refuses a repeated ID. An utterance
		// spent any other way (interrupted, answered, refused, held for review) stays spent.
		const opens = this.host.direct ? this.opensCommand(raw) : false
		if (
			opens &&
			!reviewOnly &&
			!this.reviewAfterTimeout &&
			!this.question &&
			!this.pendingBoundary &&
			!this.draft &&
			!this.proposal &&
			typeof microphoneTurn === 'number' &&
			Number.isSafeInteger(microphoneTurn) &&
			microphoneTurn > 0 &&
			microphoneTurn === this.lastTurn &&
			microphoneTurn === this.actedTurn
		) {
			this.lastTurn = microphoneTurn - 1
			this.reopenedTurn = microphoneTurn
		}
		// Local media metadata is passed separately from the untrusted peer message.
		const reading =
			microphoneTurn && typeof microphoneTurn === 'object' && 'speaking' in microphoneTurn
				? microphoneTurn
				: undefined
		const speaking = reading?.speaking
		this.speaking =
			typeof speaking === 'number' && Number.isSafeInteger(speaking) && speaking > this.lastTurn
				? speaking
				: 0
		// Only the local microphone observer can vouch for a fresh strong
		// reading. A stale meter also reports 'speaking', without this bit.
		this.liveSpeech = reading && 'live' in reading && reading.live === true ? this.speaking : 0
		this.trailingTurn = reading && 'tail' in reading && reading.tail === true ? this.speaking : 0
		this.localPicture = size
		this.currentTurn =
			typeof microphoneTurn === 'number' &&
			Number.isSafeInteger(microphoneTurn) &&
			microphoneTurn > 0
				? microphoneTurn
				: 0
		// Before the message is read: what a new turn brings is not doubted. Only a command says that the
		// person asked: a label or a notice can carry the turn before the microphone's level is told.
		if (bringsCommand(raw)) this.events?.turnHeard(this.currentTurn || this.speaking)
		// An inert label can accompany an in-flight command. It cannot release it,
		// extend its deadline or carry it across a microphone turn.
		const labelOnly = (turn: number) =>
			!reviewOnly &&
			raw !== null &&
			typeof raw === 'object' &&
			'type' in raw &&
			raw.type === 'computer.label.updated' &&
			!('updates' in raw) &&
			!('command' in raw) &&
			(microphoneTurn === undefined || turn === (this.currentTurn || speaking))
		if (this.pendingBoundary && !labelOnly(this.pendingBoundary.turn)) this.discardBoundary(true)
		if (
			this.selectionStart &&
			!labelOnly(this.selectionStart.turn) &&
			this.selectionStart.turn !== (this.currentTurn || this.liveSpeech || this.trailingTurn)
		)
			this.selectionStart = undefined
		// A draft card that stands stays for their answer; one still being checked does not.
		if (
			this.draft &&
			!this.draft.applying &&
			!this.cardStanding() &&
			(this.speaking || this.currentTurn > this.lastTurn)
		)
			this.clearPresentation()
		if (this.lateQuestion && (this.speaking || this.currentTurn > this.lastTurn))
			this.lateQuestion = false
		if (this.question) this.consumeTurn()
		// Review mode attaches speech metadata only to text events for draft
		// previews. A preceding move/click has no turn, so keep its label on
		// the same reviewed picture. Direct actions must match the local turn.
		const missingTurn = !!this.host.direct && !this.question && this.currentTurn <= this.lastTurn
		const picture =
			size && !this.question && !missingTurn
				? { size, turn: this.host.direct ? this.currentTurn : 0 }
				: undefined
		const speakingTurn = this.liveSpeech || this.trailingTurn
		const livePicture =
			size &&
			speakingTurn &&
			!this.question &&
			this.host.allowLiveNavigation &&
			this.automaticActions
				? {
						width: size.width,
						height: size.height,
						speaking: speakingTurn,
						...(this.liveSpeech && this.host.focusDraft ? { waitForDraft: true as const } : {}),
					}
				: undefined
		const received = this.events?.receive(
			raw,
			picture,
			missingTurn,
			livePicture,
			!!size,
			this.question ? undefined : size,
		)
		// After the message: an action it published has already replaced what was held,
		// and a command still streaming may replace it too.
		if (!this.speaking && this.heldSkips.length && this.events?.idle) this.flushSkips()
		return received
	}
	/** `skip` when the held command will never run, so its sender hears that. */
	private acted() {
		if (this.actedTurn !== this.lastTurn) this.actedKeys.clear()
		this.actedTurn = this.lastTurn
		// Bounded: an utterance that has run this many actions is not reopened again.
		if (this.presentKey && this.actedKeys.size < MAX_ACTIONS_PER_UTTERANCE)
			this.actedKeys.set(this.presentKey, this.answering)
		else this.actedTurn = 0
	}
	/** Whether the packet starts a command, other than a key, wheel or timing one, not seen before. */
	private opensCommand(raw: unknown): boolean {
		if (!raw || typeof raw !== 'object' || !('type' in raw) || raw.type !== 'computer.commands')
			return false
		const updates = 'updates' in raw && Array.isArray(raw.updates) ? raw.updates : []
		let opens = false
		for (const update of updates.slice(0, 64)) {
			if (!update || typeof update !== 'object') continue
			const { op, command_id: id, command, command_type: type } = update as Record<string, unknown>
			if ((op !== 'begin' && op !== 'ready') || typeof id !== 'string' || !id) continue
			const kind =
				op === 'begin'
					? type
					: command && typeof command === 'object' && 'type' in command
						? command.type
						: undefined
			if (typeof kind !== 'string' || NATIVE_SCREEN_COMMANDS.has(kind)) continue
			if (this.openedCommands.has(id)) continue
			if (this.openedCommands.size >= MAX_OPENED_COMMANDS)
				this.openedCommands.delete(this.openedCommands.values().next().value as string)
			this.openedCommands.add(id)
			opens = true
		}
		return opens
	}
	private discardBoundary(skip = false) {
		const pending = this.pendingBoundary
		if (pending) clearTimeout(pending.timer)
		this.pendingBoundary = undefined
		if (skip) this.skipCommand(pending?.commandId)
	}
	private expireBoundary() {
		if (!this.pendingBoundary) return
		this.discardBoundary(true)
		this.host.turnIssue?.('voiceBoundaryExpired')
	}
	private awaitSpeechBoundary(
		turn: number,
		value: Extract<LiveIntent, { kind: 'task' | 'draft' }>,
		picture?: LivePictureSize,
		point?: LiveScreenPoint,
	) {
		this.discardBoundary(true)
		const budget =
			value.kind === 'draft' && point
				? Math.min(COMMAND_SETTLE_MS, point.expiresAt - Date.now())
				: COMMAND_SETTLE_MS
		const until = Math.min(this.selectionDeadline, performance.now() + budget)
		// Reserve this edit once. Discarding it must not allow the same speech
		// to be replayed with another command ID or a later picture.
		if (value.kind === 'draft') this.lastTurn = turn
		this.pendingBoundary = {
			turn,
			value,
			picture,
			point,
			until,
			// Expiration only discards. A timer cannot establish silence.
			timer: setTimeout(() => this.expireBoundary(), until - performance.now()),
			...(this.answering ? { commandId: this.answering } : {}),
			...(this.presentKey ? { key: this.presentKey } : {}),
		}
		this.host.speechBoundary?.('voiceBoundaryPending')
	}
	/** Local meter boundary only. Peer messages and elapsed time never release work. */
	speechSettled(turn: unknown, size?: LivePictureSize, sessionId?: unknown) {
		if (typeof turn === 'number' && sessionId === this.sessionId && this.heldSkips.length)
			this.flushSkips()
		const pending = this.pendingBoundary
		if (!pending || !sessionId || sessionId !== this.sessionId) return
		if (performance.now() >= pending.until) return this.expireBoundary()
		const { picture, value, point } = pending
		const drop =
			turn !== null &&
			typeof turn === 'object' &&
			!Array.isArray(turn) &&
			Object.keys(turn).length === 2 &&
			'speaking' in turn &&
			turn.speaking === pending.turn &&
			'tail' in turn &&
			turn.tail === true
		if (
			(!drop && turn !== pending.turn) ||
			(value.kind === 'draft' ? pending.turn !== this.lastTurn : pending.turn <= this.lastTurn) ||
			!this.automaticActions ||
			!this.host.allowLiveNavigation ||
			!this.events?.idle ||
			this.question ||
			this.proposal ||
			this.draft ||
			!this.host.available() ||
			this.host.working?.() ||
			this.host.targetIssue?.() ||
			(picture &&
				(size?.width !== picture.width ||
					size.height !== picture.height ||
					value.capturedAt === undefined ||
					Date.now() < value.capturedAt ||
					Date.now() >= value.capturedAt + selectionLifetimeMs)) ||
			(point && (point.screenId !== sessionId || !selectionCurrent(point)))
		)
			return this.discardBoundary(true)
		if (value.kind === 'draft') {
			// A drop in volume is insufficient for any edit. The renderer
			// continues observing for quiet without renewing the deadline.
			if (drop) return
			const focus = this.host.focusDraft
			if (
				!point ||
				!picture ||
				!focus ||
				(value.app.toLowerCase() === 'terminal' && !this.host.prepareDraft)
			)
				return this.discardBoundary(true)
			this.discardBoundary()
			this.host.speechBoundary?.('voiceBoundaryQuiet')
			this.answerAs(pending.commandId, () => void this.proposeDraft(value, point, focus))
			return
		}
		// A foreground drop can finish a launch or one named selection.
		// A route still needs actual quiet within the original deadline.
		if (drop && !singleAppLaunch(value.task) && !(point && isSingleNamedSelection(value))) return
		const priorTurn = this.lastTurn
		this.lastTurn = pending.turn
		this.presentKey = pending.key
		this.discardBoundary()
		this.reset()
		this.host.speechBoundary?.(drop ? 'voiceBoundaryDrop' : 'voiceBoundaryQuiet')
		if (drop && !picture) this.host.liveLaunch?.()
		else if (drop && point) this.host.liveSelection?.()
		this.answerAs(pending.commandId, () => this.offerTask(value, point, true, priorTurn))
	}
	/** Runs `act` as the answer to a text command that was held, so its action can be answered too.
	 * `inputSent`: an input of that command already went out, so it is never answered as failed. */
	private answerAs(commandId: string | undefined, act: () => void, inputSent = false) {
		const previous = this.answering
		const previousSent = this.answeringSent
		this.answering = commandId
		this.answeringSent = inputSent
		try {
			this.presented(act)
		} finally {
			this.answering = previous
			this.answeringSent = previousSent
		}
	}
	/** Runs what a text command asked for. A command nothing answered or took over ran nothing, and is
	 * answered so here: every command gets exactly one answer. */
	private presented(act: () => void) {
		const command = this.answeringCommand
		this.claimed = false
		act()
		if (!command || this.claimed || this.holds(command.commandId)) return
		this.answerCommand(command, 'failed')
	}
	/** One result for a text command: done, or certainly not run. A
	 * command one of whose inputs already went out is never answered as not run: it is answered as
	 * failed with what to look at, so that nothing of it is done again unseen. */
	private answerCommand(command: TextCommand | undefined, status: 'succeeded' | 'failed') {
		if (!command || this.closed || command.sessionId !== this.sessionId) return
		if (status === 'failed' && command.inputSent) return this.cutCommand(command)
		const { sessionId, commandId } = command
		this.sendAnswer(
			status === 'failed'
				? { sessionId, commandId, status, code: 'execution_failed' }
				: { sessionId, commandId, status, timestamp: monotonicSeconds() },
		)
	}

	/** It may have run in part. Interrupted only where the person stopped it. */
	private cutCommand(command: TextCommand | undefined, byPerson = false) {
		if (!command || this.closed || command.sessionId !== this.sessionId) return
		const { sessionId, commandId } = command
		this.sendAnswer(
			byPerson
				? { sessionId, commandId, ...BY_PERSON }
				: {
						sessionId,
						commandId,
						status: 'failed',
						code: 'execution_failed',
						output: MAY_HAVE_GONE_OUT,
						reason: MAY_HAVE_GONE_OUT,
					},
		)
	}

	/** Whether this command still waits for something that answers it. */
	private holds(commandId: string) {
		return (
			this.answeredCommands.has(commandId) ||
			this.heldSkips.some((held) => held.id === commandId) ||
			this.pendingBoundary?.commandId === commandId ||
			this.draft?.command?.commandId === commandId ||
			this.proposal?.command?.commandId === commandId
		)
	}

	/** Answers the command of a draft or proposal that will not run, and forgets it. `execution_failed`
	 * when something else took its place, `user_input` when the person or the reply stopped it. */
	private releaseHeld(why: TextSkip = 'execution_failed', typed = false) {
		for (const held of [this.draft, this.proposal]) {
			const command = held?.command
			if (!held || !command) continue
			held.command = undefined
			// Stopped by the person, also where nothing of it went out yet.
			if (why === 'user_input') this.cutCommand(command, true)
			else if (why === 'execution_failed') this.answerCommand(command, 'failed')
			else if (command.inputSent) this.cutCommand(command, typed)
			else this.answerSkip(command.commandId, why)
		}
	}

	/** The command of the proposal `takeProposal` just returned as approved. */
	takeApprovedCommand(): TextCommand | undefined {
		const command = this.approved
		this.approved = undefined
		return command
	}

	/**
	 * Every answer of this session goes out here, once for each command: one already answered by any
	 * path is never answered again. Only a command that succeeded has a clock, and no result sent to
	 * the service has words.
	 */
	private sendAnswer(result: ScreenClickResult) {
		// However a command ends, its preview goes. A label that was drawn has taken its place by now.
		// Ink of one that did not run goes too.
		this.dropPreview(result.commandId, result.status === 'failed' || result.status === 'skipped')
		if (this.answeredCommands.has(result.commandId)) return
		this.keepAnswered(result.commandId, result.status)
		this.host.clickResult?.(result)
		// Nothing asks about its planning again; its id is what keeps it from running twice.
		this.events?.forget(result.commandId)
		this.answerDuplicates(result.commandId, result.status)
		// A click that never got to whoever runs it ends as the command that named it.
		const click = this.unrunClicks.get(result.commandId)
		if (click === undefined) return
		this.unrunClicks.delete(result.commandId)
		this.sendAnswer({ ...result, commandId: click })
	}
	private showPreview(
		id: string,
		label?: { readonly drawing: LiveDrawing; readonly picture: LivePictureSize },
	) {
		if (!label) return this.dropPreview(id)
		if (this.closed || this.answeredCommands.has(id) || !this.host.preview) return
		// Nothing of a command that is not to run is shown as it arrives.
		if (this.closedLabels.has(id) || this.events?.plannedBeforeEnd(id)) return
		this.previews.add(id)
		const key = previewKey(id)
		this.host.preview(
			key,
			{ drawing: { ...label.drawing, id: key }, picture: label.picture },
			() => !this.closed && this.previews.has(id),
		)
	}

	private dropPreview(id: string, refused = false) {
		if (this.previews.delete(id)) this.host.preview?.(previewKey(id))
		// Ink that was arriving and is not coming: what is drawn stays, unless it was refused.
		this.putInk(this.ink.abandon(id, refused))
	}

	/** Draws ink that is still arriving, when nothing that came before it is still to run: each stroke
	 * goes on from where the one before it left the pen. Otherwise it is drawn when its turn comes. */
	private showInk(
		id: string,
		ink?: { readonly command: Record<string, unknown>; readonly picture: LivePictureSize },
	) {
		if (!ink) return this.dropPreview(id)
		if (
			this.closed ||
			this.question ||
			this.lateQuestion ||
			this.answeredCommands.has(id) ||
			this.queuedNative.size ||
			this.nativeRunning ||
			this.events?.plannedBeforeEnd(id)
		)
			return
		// Nothing is drawn while too little of it has come to say what it draws.
		this.putInk(this.ink.preview(id, ink.command, ink.picture))
	}

	private putInk(ops: readonly InkOp[]) {
		if (!ops.length) return
		const epoch = this.nativeEpoch
		// Taking something back off the screen is right whatever was ended since it was asked.
		const dropping = ops.every((op) => op.kind === 'drop')
		void this.host
			.ink?.(ops, () => !this.closed && (dropping || epoch === this.nativeEpoch))
			.catch(() => false)
	}

	/** The person cleared the drawings, erased one, or closed or moved a panel. It is noted on the next result,
	 * which starts no reply of its own; the peer does not send these notes to the model yet. */
	drawingChanged(change: PanelChange | { readonly kind: 'cleared' }) {
		if (this.closed) return
		if (change.kind === 'cleared') {
			this.ink.reset()
			this.drawingNotes = [
				'The person cleared the drawings on the screen. The drawing tools are reset: start the next stroke with absolute coordinates.',
			]
			return
		}
		if (change.kind !== 'moved')
			for (const key of change.keys) {
				const id = previewed(key)
				if (id !== undefined && this.previews.delete(id)) this.closedLabels.add(id)
			}
		const note =
			change.kind === 'closed'
				? 'The person closed a panel you drew, with the labels on it.'
				: change.kind === 'erased'
					? 'The person erased one of your drawings. The others are still on the screen.'
					: `The person moved a panel you drew, with the labels on it. It now spans ${JSON.stringify(change.from)} to ${JSON.stringify(change.to)} in the picture.`
		this.drawingNotes = [...this.drawingNotes, note].slice(-4)
	}

	private consumeTurn() {
		this.discardBoundary(true)
		this.selectionStart = undefined
		this.launchTurn = 0
		this.pendingEdit = undefined
		this.beganSpeaking = 0
		if (this.currentTurn <= this.lastTurn) return false
		this.lastTurn = this.currentTurn
		return true
	}
	private present(intent: LiveIntent, clickId?: string) {
		let value = intent
		// A stop of an earlier reply that arrives late stops and clears nothing that was asked since.
		const answering = this.answering
		if (value.kind === 'stop' && answering && this.events?.datedBeforeStop(answering)) {
			this.claimed = true
			this.skipCommand(answering)
			return
		}
		this.drawingRevision++
		const pendingEdit = this.pendingEdit
		this.pendingEdit = undefined
		// Ahead of everything else: a stop does not depend on what is open or which utterance it counts to.
		if (value.kind === 'stop') return this.stopSpoken()
		if (this.question) {
			// A question only reads: anything but its shown answer did not run.
			const command = this.answeringCommand
			this.claimed = true
			this.answerCommand(command, this.finishQuestion(value) ? 'succeeded' : 'failed')
			return
		}
		if (this.lateQuestion) {
			this.lateQuestion = false
			this.host.turnIssue?.('voiceQuestionLate')
			return
		}
		if (this.cardStanding() && (value.kind === 'reply' || value.kind === 'clarify'))
			return this.besideCard(value)
		// Nor is it lost to anything else the model says while they have said nothing since it went up,
		// or had planned before it did.
		if (
			this.cardStanding() &&
			value.kind !== 'point' &&
			value.kind !== 'mark' &&
			!(this.answering ? this.ofNewRequest(this.answering) : this.heardSinceCard())
		)
			return this.answerCommand(this.answeringCommand, 'failed')
		const commandId = this.answering
		// What a question stands about does not lose it by coming again without the mark.
		const standing = this.proposal
		if (
			value.kind === 'task' &&
			standing?.personActs !== undefined &&
			sameNamedPress(standing.task, value.task) &&
			this.cardStanding()
		)
			value = { ...value, confirm: true }
		// Work planned before what was planned was last ended does nothing, however late it comes.
		if (
			commandId &&
			value.kind !== 'reply' &&
			value.kind !== 'clarify' &&
			(this.events?.plannedBeforeEnd(commandId) ||
				(value.kind === 'draft' && this.events?.plannedBeforeMiss(commandId)))
		) {
			this.claimed = true
			this.skipCommand(commandId)
			this.skipCommand(clickId)
			return
		}
		if (value.kind === 'screen') {
			// Looking spends nothing of the utterance: what was asked is done on the new picture.
			const command = this.answeringCommand
			const shown = this.host.showScreen?.(value.number)
			if (!shown) return this.answerCommand(command, 'failed')
			this.claimed = true
			const finish = (done: boolean) => this.answerCommand(command, done ? 'succeeded' : 'failed')
			void shown.then(finish, () => finish(false))
			return
		}
		this.replied(commandId ? this.events?.plannedAt(commandId) : undefined)
		// A late completion retires only the utterance it began on. It cannot
		// authorize a task with, or consume, the next microphone turn.
		const selection = this.selectionStart
		this.selectionStart = undefined
		const settled = this.settledStart
		this.settledStart = undefined
		const launchTurn = this.launchTurn
		this.launchTurn = 0
		let priorTurn = this.lastTurn
		let fresh = this.startedTurn === this.currentTurn && this.startedTurn > priorTurn
		// The capture time belongs to the packet, not to what was asked.
		const key = JSON.stringify({ ...intent, capturedAt: undefined })
		this.presentKey = key
		const repeated = fresh && this.reopenedTurn === this.startedTurn && this.actedKeys.has(key)
		if (repeated) {
			// The same action again on the same utterance is the model repeating itself.
			fresh = false
			priorTurn = this.startedTurn
			// Its action already ran: it is never answered as one that did not.
			this.claimed = true
			this.retireDuplicate(this.answeringCommand?.commandId, this.actedKeys.get(key))
		}
		this.reopenedTurn = 0
		this.lastTurn = Math.max(this.lastTurn, this.startedTurn)
		if (this.closed) return
		// An answered question cannot also authorize a later action on the
		// same residual audio, even if it arrives on a newer picture.
		if (selection && (value.kind === 'reply' || value.kind === 'clarify'))
			this.lastTurn = Math.max(this.lastTurn, selection.turn)
		// A screen decision belongs to the display and session that supplied
		// the picture, regardless of language, task text or review policy.
		if (
			value.kind === 'task' ||
			value.kind === 'correct' ||
			value.kind === 'draft' ||
			value.kind === 'clearDraft'
		) {
			const error = this.host.targetIssue?.()
			if (error) {
				this.reset()
				this.last = undefined
				if (this.host.available()) this.view = { running: false, error }
				this.host.refresh()
				return
			}
		}
		let point: LiveScreenPoint | undefined
		if (
			(value.kind === 'task' && value.at) ||
			value.kind === 'draft' ||
			value.kind === 'clearDraft'
		) {
			const remaining = Math.floor(this.selectionDeadline - performance.now())
			const now = Date.now()
			const expires = Math.min(now + remaining, (value.capturedAt ?? 0) + selectionLifetimeMs)
			if (expires > now && value.at) point = this.host.locate?.(value.at, expires)
			if (point) {
				const revision = this.pictureRevision
				const original = point
				point = {
					...original,
					...(clickId ? { clickId } : {}),
					current: () => revision === this.pictureRevision && original.current(),
				}
			}
			if (point && value.kind === 'task' && value.following) {
				const first = point
				const rest: LiveScreenPoint[] = []
				for (const at of value.following) {
					const next = this.host.locate?.(at, expires)
					if (!next || next.screenId !== first.screenId || next.expiresAt !== first.expiresAt) {
						point = undefined
						break
					}
					rest.push(next)
				}
				if (point)
					point = {
						...first,
						following: rest.map(({ x, y }) => ({ x, y })),
						current: () => first.current() && rest.every((p) => p.current()),
					}
			}
			// A failed placement must not turn into an unscoped desktop search.
			if (!point || !selectionCurrent(point)) {
				this.skipCommand(this.answering)
				this.taskMissed()
				this.host.issue?.('screenTaskBlocked')
				this.reset()
				this.host.refresh()
				return
			}
		}
		if (value.kind === 'draft' || value.kind === 'clearDraft') {
			// Only retain a complete, positioned draft for a host that will
			// independently verify the field. Never turn a task into an edit.
			if (
				!fresh &&
				value.kind === 'draft' &&
				selection &&
				selection.turn > priorTurn &&
				selection.turn === this.liveSpeech &&
				(this.startedLive || this.startedTurn === selection.turn) &&
				selection.revision === this.pictureRevision &&
				selection.picture.width === this.localPicture?.width &&
				selection.picture.height === this.localPicture.height &&
				this.automaticActions &&
				this.host.allowLiveNavigation &&
				this.host.focusDraft &&
				(value.app.toLowerCase() !== 'terminal' || this.host.prepareDraft) &&
				this.host.available() &&
				!this.host.working?.() &&
				!pendingEdit &&
				!clickId &&
				point &&
				point.screenId === this.sessionId &&
				!point.following &&
				!point.clickId &&
				!point.draft &&
				performance.now() < this.selectionDeadline
			)
				return this.awaitSpeechBoundary(selection.turn, value, selection.picture, point)
			if (!fresh)
				return this.rejectTurn(
					priorTurn,
					value.kind === 'draft' ? 'voiceBlockedDraft' : 'voiceBlockedClear',
				)
			if (
				!point ||
				!this.host.available() ||
				this.host.working?.() ||
				(value.app.toLowerCase() === 'terminal' && !this.host.prepareDraft) ||
				(value.kind === 'clearDraft' && !this.host.prepareClear)
			) {
				this.host.issue?.('screenTaskBlocked')
				return
			}
			if (value.kind === 'clearDraft') {
				const prepare = this.host.prepareClear
				const { app } = value
				const field = point
				if (prepare) void this.previewEdit(app, field, (signal) => prepare(app, field, signal))
				return
			}
			const focus = this.automaticActions ? this.host.focusDraft : undefined
			if (value.prose || focus) {
				void this.proposeDraft(value, point, focus)
				return
			}
			if (value.app.toLowerCase() === 'terminal') {
				// Apple Terminal requires a separate native grant. Ordinary desktop
				// typing is never a fallback for a rejected Terminal draft.
				if (this.host.prepareDraft)
					void this.previewDraft(value.text, point, this.host.prepareDraft)
				return
			}
			point = { ...point, draft: { app: value.app, text: value.text } }
			value = { kind: 'task', task: draftTask }
		}
		if (this.host.working?.()) {
			// A read-only answer must not replace a running task or its permission
			// controls. The operator can still be releasing a completed turn here.
			if (value.kind === 'reply' || value.kind === 'clarify') {
				if (this.host.targetIssue?.()) return
				const text = screenReply(value.kind === 'reply' ? value.text : value.question)
				const warning = text ? panelActionWarning(text, { observing: true }) : undefined
				this.answerCommand(this.answeringCommand, text && !warning ? 'succeeded' : 'failed')
				if (!text) return
				// In place of a reply that claims what nothing confirmed, what to check is said. A card
				// of the running work may be in front of it, so it is kept until the person has read it.
				if (warning && this.host.warned) this.host.warned(warning)
				else this.voiceNote = { id: randomUUID(), text: warning ?? text }
				this.host.refresh()
				return
			}
			// A correction replaces the outstanding step only after the host
			// has acknowledged cancellation. Never run a late partial.
			if (fresh && (value.kind === 'task' || value.kind === 'correct')) {
				// A flagged request needs its own card. Never queue it behind running work,
				// but a flagged correction still withdraws the work it replaces.
				if (this.automaticActions && value.kind === 'correct' && value.confirm)
					this.host.interrupt?.(true)
				const accepted =
					this.automaticActions &&
					!value.confirm &&
					(point
						? this.host.steer?.(value.task, false, point)
						: this.host.steer?.(value.task, value.kind === 'correct'))
				if (accepted) {
					this.claimed = true
					if (this.answering) this.unrunClicks.delete(this.answering)
					this.retireBlocked()
					this.acted()
				}
				if (!accepted) this.host.issue?.('screenTaskBlocked')
			}
			return
		}
		if (!this.host.available()) return
		// Only a complete navigation task may finish just ahead of the
		// local quiet reading. No raw pointer pair or generic task.
		const awaitingQuiet =
			this.startedLive &&
			launchTurn > priorTurn &&
			launchTurn === this.liveSpeech &&
			!this.trailingTurn
		if (
			launchTurn > priorTurn &&
			(awaitingQuiet || launchTurn === (this.trailingTurn || this.currentTurn)) &&
			this.automaticActions &&
			!pendingEdit &&
			!clickId &&
			performance.now() < this.selectionDeadline &&
			value.kind === 'task' &&
			!value.at &&
			!value.following &&
			!point &&
			singleAppLaunch(value.task)
		) {
			if (awaitingQuiet) return this.awaitSpeechBoundary(launchTurn, value)
			// Spend the serial before handoff, even if the host declines.
			this.lastTurn = launchTurn
			this.reset()
			this.host.liveLaunch?.()
			return this.offerTask(value, undefined, true, priorTurn)
		}
		// The command began on a finished, unspent utterance, so that utterance asked for it. The person
		// starting to speak again before its last packet does not withdraw it: a command is bound to its
		// picture, never to the speech around it. The utterance is spent above, so a repeat stays refused.
		if (
			!fresh &&
			!repeated &&
			this.startedTurn > priorTurn &&
			settled?.turn === this.startedTurn &&
			settled.revision === this.pictureRevision &&
			settled.picture.width === this.localPicture?.width &&
			settled.picture.height === this.localPicture.height &&
			this.host.direct &&
			this.automaticActions &&
			!pendingEdit &&
			!clickId &&
			isSingleNamedSelection(value) &&
			point &&
			selectionCurrent(point) &&
			performance.now() < this.selectionDeadline
		) {
			this.reset()
			this.host.liveSelection?.()
			return this.offerTask(value, point, true, priorTurn)
		}
		// Do not spend an utterance on a premature launch. A full route can
		// arrive later on the same turn, once foreground speech subsides.
		// A single named selection can finish over lower background audio.
		// Both endpoints need the same local display and microphone turn.
		// Do not promote that evidence to a general settled turn, or carry it
		// across an effect, gap, pointer pair, coordinate sequence or draft.
		if (
			!fresh &&
			selection &&
			selection.turn > priorTurn &&
			selection.turn === (this.currentTurn || this.trailingTurn || (awaitingQuiet && launchTurn)) &&
			selection.revision === this.pictureRevision &&
			selection.picture.width === this.localPicture?.width &&
			selection.picture.height === this.localPicture.height &&
			this.automaticActions &&
			!pendingEdit &&
			!clickId &&
			value.kind === 'task' &&
			performance.now() < this.selectionDeadline
		) {
			// On a drop alone the route must both start and finish after the
			// drop. Otherwise require an independently measured quiet boundary.
			if (
				(awaitingQuiet ||
					(this.startedLive && this.currentTurn === selection.turn) ||
					(selection.afterDrop && this.trailingTurn === selection.turn)) &&
				!point &&
				!value.at &&
				!value.following &&
				value.capturedAt !== undefined &&
				isNamedNavigation(value.task)
			) {
				if (awaitingQuiet) return this.awaitSpeechBoundary(selection.turn, value, selection.picture)
				this.lastTurn = selection.turn
				this.reset()
				return this.offerTask(value, undefined, true, priorTurn)
			}
			if (isSingleNamedSelection(value) && point && selectionCurrent(point)) {
				if (awaitingQuiet)
					return this.awaitSpeechBoundary(selection.turn, value, selection.picture, point)
				this.lastTurn = selection.turn
				this.reset()
				this.host.liveSelection?.()
				return this.offerTask(value, point, true, priorTurn)
			}
		}
		const previous =
			value.kind === 'reply' &&
			this.last &&
			this.last.turn === this.startedTurn &&
			this.view?.result === this.last.text &&
			!this.voiceNote &&
			performance.now() - this.last.at < 700
				? this.last.text
				: undefined
		// Distinct command IDs can repeat the complete answer within one utterance.
		// Preserve its presentation and original deadline without suppressing a new turn.
		if (
			previous &&
			value.kind === 'reply' &&
			this.startedTurn > 0 &&
			this.currentTurn === this.startedTurn &&
			screenReply(value.text) === previous
		)
			return this.answerCommand(this.answeringCommand, 'succeeded')
		// An early task cannot erase the last readable answer.
		if (
			!(this.host.direct && this.speaking && value.kind === 'task' && this.view?.result) &&
			!(this.cardStanding() && (value.kind === 'point' || value.kind === 'mark'))
		)
			this.reset()
		if (
			this.host.direct &&
			this.speaking &&
			this.speaking === this.beganSpeaking &&
			value.kind === 'task' &&
			!value.at
		) {
			const key = draftKey(value.task, false)
			if (key) {
				this.pendingEdit = {
					turn: this.speaking,
					key,
					until: performance.now() + VOICE_RESPONSE_WINDOW_MS,
				}
				return
			}
		}
		if (
			this.host.direct &&
			fresh &&
			value.kind === 'correct' &&
			pendingEdit?.turn === this.currentTurn &&
			performance.now() < pendingEdit.until &&
			pendingEdit.key === draftKey(value.task, true)
		) {
			value = { ...value, kind: 'task' }
		}
		// The task it corrects is over: the command is answered as not run.
		if (value.kind === 'correct') return
		if (value.kind === 'point' || value.kind === 'mark') {
			const drawing = this.drawingRevision
			const picture = this.pictureRevision
			const current = () =>
				!this.closed &&
				drawing === this.drawingRevision &&
				picture === this.pictureRevision &&
				this.host.available() &&
				!this.host.working?.()
			const shown =
				(!this.host.direct || fresh) &&
				(value.kind === 'point'
					? this.host.point?.(value.x, value.y, current)
					: this.host.mark?.(value.mark, current))
			this.last = undefined
			const command = this.answeringCommand
			if (shown instanceof Promise) {
				this.claimed = true
				this.host.refresh()
				const finish = (visible: boolean) => {
					this.answerCommand(command, visible ? 'succeeded' : 'failed')
					if (!current() || this.cardStanding()) return
					this.view = visible ? { running: false, replyId: randomUUID() } : undefined
					this.host.refresh()
				}
				void shown.then(finish, () => finish(false))
				return
			}
			this.answerCommand(command, shown ? 'succeeded' : 'failed')
			if (!this.cardStanding())
				this.view = shown ? { running: false, replyId: randomUUID() } : undefined
			this.host.refresh()
			return
		}
		if (value.kind === 'task') {
			return this.offerTask(value, point, fresh, priorTurn)
		}
		const shown = this.showAnswer(value, previous)
		this.answerCommand(this.answeringCommand, shown ? 'succeeded' : 'failed')
		this.host.refresh()
	}

	/** The person said to stop: as for the Stop button, nothing from before runs, the work is given up
	 * and an open question ends. */
	private stopSpoken() {
		const command = this.answeringCommand
		this.replied(command && this.events?.plannedAt(command.commandId))
		// The utterance that said it is spent.
		this.lastTurn = Math.max(this.lastTurn, this.startedTurn, this.currentTurn)
		this.actedTurn = 0
		this.selectionStart = undefined
		this.settledStart = undefined
		this.launchTurn = 0
		this.events?.stopped()
		// A label or ink still arriving stops being shown, as after Escape.
		this.events?.endPreview()
		this.personStops++
		this.dropQueued('interrupted')
		this.answerCommand(command, 'succeeded')
		this.host.interrupt?.(true)
		if (this.question) return this.endQuestion('voiceQuestionSkipped')
		this.clearPresentation()
	}

	private offerTask(
		value: Extract<LiveIntent, { kind: 'task' }>,
		point: LiveScreenPoint | undefined,
		fresh: boolean,
		priorTurn: number,
	) {
		this.last = undefined
		// A timeout may require review, but cannot relax the original turn checks.
		if (this.host.direct && !fresh)
			return this.rejectTurn(priorTurn, point ? 'voiceBlockedSelection' : 'voiceBlockedTask')
		// The peer sees the control in any language. Its flag can only add a review.
		if (this.automaticActions && !value.confirm) {
			const accepted = point
				? this.host.dispatch?.(value.task, point)
				: this.host.dispatch?.(value.task)
			// Accepted, or nobody can say: whoever runs it answers it, and the click with it.
			if (accepted !== false) {
				this.claimed = true
				if (this.answering) this.unrunClicks.delete(this.answering)
			}
			if (accepted) {
				this.retireBlocked()
				return this.acted()
			}
			// Only an explicit refusal proves the host neither started nor queued
			// the click. Missing or uncertain execution results are not refusals.
			if (accepted === false) {
				this.answerCommand(this.answeringCommand, 'failed')
				this.taskMissed()
			}
			this.host.issue?.('screenTaskBlocked')
			return
		}
		const automatic = this.automaticActions && this.host.allowLiveNavigation === true
		if (!canReviewNavigation(value.task, point, automatic)) {
			this.host.issue?.('screenTaskBlocked')
			return
		}
		const id = `voice-proposal:${randomUUID()}`
		const renew = this.renewal(value, point)
		// A press, by place or by the name it was made of: a task finds its own way on the screen it sees.
		const press = !!point || /^(?:in .+?, )?click\b/iu.test(value.task)
		const seen =
			value.confirm && press && !point?.draft && this.host.liveInput
				? this.describeTarget(point, this.nativeStop.signal)
				: undefined
		const command = this.answeringCommand
		this.proposal = {
			id,
			task: value.task,
			point,
			renew,
			...(seen ? { seen } : {}),
			...(value.confirm ? { personActs: this.personActs } : {}),
			...(command ? { command } : {}),
			...(value.confirm && point && value.at
				? { places: [value.at, ...(value.following ?? [])] }
				: {}),
		}
		this.raiseCard({
			id,
			title: point?.draft
				? `Insert draft in ${point.draft.app}?`
				: this.reviewAfterTimeout
					? 'A voice response was delayed. Run this action?'
					: 'Run this task?',
			detail: point?.draft
				? JSON.stringify(point.draft.text)
				: value.confirm
					? questionDetail(value.task)
					: value.task,
			once: false,
			provider: { allow: 'Run', keep: 'Dismiss' },
		})
		this.host.refresh()
		if (seen && point) void this.sayWhere(id, value.task, seen)
	}

	/** Adds to a named press's card where it goes, once the host has read that. */
	private async sayWhere(id: string, what: string, seen: Promise<LiveTargetAbout | undefined>) {
		const about = await seen
		const approval = this.view?.approval
		if (!about || !this.view || approval?.id !== id) return
		this.view = {
			...this.view,
			approval: { ...approval, detail: questionDetail(what, about) },
		}
		this.host.refresh()
	}

	/** A person needs longer than a picture lasts. Their approval may place the same spot again while
	 * no effect, gap or display change was seen. The host then also checks its name. */
	private renewal(
		value: Extract<LiveIntent, { kind: 'task' }>,
		point: LiveScreenPoint | undefined,
	): (() => LiveScreenPoint | undefined) | undefined {
		const at = value.at
		if (!this.automaticActions || !value.confirm || !point || !at) return
		if (point.draft) return
		const revision = this.pictureRevision
		const spots = [point, ...(point.following ?? [])]
		const places = [at, ...(value.following ?? [])]
		return () => {
			// One about to lapse would do so while what is there is looked at again.
			if (selectionCurrent(point) && point.expiresAt - Date.now() > LOOK_MS) return point
			// The point's own `current` ends with its picture, so what else it stands for is asked of the
			// screen and of the new placement, for each press of a sequence.
			const expires = Date.now() + selectionLifetimeMs
			const placed: LiveScreenPoint[] = []
			for (const [index, place] of places.entries()) {
				const next = this.host.locate?.(place, expires)
				const spot = spots[index]
				if (!next || !spot || !samePlace({ ...spot, screenId: point.screenId }, next)) return
				placed.push(next)
			}
			const [first, ...rest] = placed
			return {
				...first,
				// A sequence reads the name of each control as it goes; one press is asked to.
				...(rest.length
					? { following: rest.map(({ x, y }) => ({ x, y })) }
					: { named: true as const }),
				...(point.clickId ? { clickId: point.clickId } : {}),
				current: () => revision === this.pictureRevision && placed.every((p) => p.current()),
			}
		}
	}

	private async proposeDraft(
		value: Extract<LiveIntent, { kind: 'draft' }>,
		point: LiveScreenPoint,
		focus: Output['focusDraft'],
	) {
		this.reset()
		this.last = undefined
		const key = this.presentKey
		const command = this.answeringCommand
		const id = randomUUID()
		const controller = new AbortController()
		const remaining = Math.max(0, point.expiresAt - Date.now())
		// An input may go out from here on, so a draft replaced midway is never said to be unrun.
		this.draft = {
			id,
			controller,
			expires: performance.now() + remaining,
			...(command ? { command: { ...command, inputSent: true as const } } : {}),
		}
		// Ends when the person acts, or anything else ends what was planned, from the focus check on.
		const planned = this.nativeEpochStop.signal
		/**
		 * Ends the draft with nothing more sent. Only a draft none of whose input went out (`unsent`) is
		 * answered, as failed, so the session may take another way. Any other is left unanswered, so that
		 * nothing invites the same click or text again.
		 */
		const refuse = (
			reason: DraftRefusal | VoiceDraftRoute = 'voiceDraftBoundary',
			unsent = false,
			byPerson = false,
		) => {
			if (this.draft?.id !== id) return
			this.host.turnIssue?.(reason)
			this.noteDraft(reason)
			this.settleDraft(command, unsent ? 'failed' : undefined, byPerson)
			this.reset()
			const line = this.draftLine(reason)
			if (line && this.host.available() && !this.host.working?.())
				this.view = { running: false, error: line }
			this.host.refresh()
		}
		// While the field check runs, a press may be on its way: an expiry then is never answered.
		this.timer = setTimeout(() => refuse('voiceDraftStale'), remaining)
		this.view = { running: true, step: 'Working' }
		this.host.refresh()
		// With Full access a field this check cannot read is still typed into: the virtual
		// pointer clicks it unless it already has the keyboard, then the text goes to the field in front.
		// A terminal keeps its own path. A secure field, such as a password, refuses the text in the helper.
		const typeLive = (focused: boolean, unsent: boolean, found?: FocusedDraft) =>
			this.host.direct && this.automaticActions && this.host.liveInput && !terminalApp(value.app)
				? this.typeLive(id, value, point, focused, unsent, key, refuse, planned, command, found)
				: refuse(undefined, unsent)
		let boundary: DraftBoundary | FocusedDraft | undefined
		try {
			// A failed focus check must never fall back to typing into another field.
			boundary = focus
				? await focus(value.app, point, controller.signal)
				: await this.host.boundary?.(value.app, point, controller.signal)
		} catch (error) {
			const issue = draftIssue(error)
			// The helper's own word for the check that refused, ahead of what comes of the refusal.
			const check = draftCheckWord(
				error && typeof error === 'object' && 'check' in error ? error.check : undefined,
			)
			if (check && this.draft?.id === id) this.noteDraft(`voiceDraftCheck.${check}`)
			// The focus step refuses before its press, or says the press may have gone out. A check without
			// that step can focus a Terminal on its own, so what it refuses is never answered.
			const unsent = !!focus && issue !== 'voiceDraftPressUncertain'
			if (issue === 'voiceDraftBoundary' && this.draftCurrent(id) && selectionCurrent(point))
				return typeLive(false, unsent)
			return refuse(issue, unsent)
		}
		// A field that already had the keyboard was not pressed: nothing of the draft has gone out yet.
		const unsent = !!focus && !!boundary && 'pressed' in boundary && boundary.pressed === false
		try {
			if (!this.draftCurrent(id) || !selectionCurrent(point))
				return refuse('voiceDraftStale', unsent)
			// Retire the pre-click picture for subsequent commands. The current draft
			// remains pinned to its post-focus stamp and original expiry.
			if (focus && boundary && 'pressed' in boundary && boundary.pressed)
				this.events?.retirePictures()
			const terminal = value.app.toLowerCase() === 'terminal'
			const drawn = !!focus && boundary?.review === true
			const reviewed = terminal || drawn
			// Placeholder text can follow the caret at the empty start of a drawn
			// editor, so dictation can start there. After a space it could join
			// onto the following word, so it is refused.
			const atCaret = drawn && boundary?.atEnd === false && boundary?.boundary === 'empty'
			if (
				!boundary ||
				typeof boundary.atEnd !== 'boolean' ||
				(!boundary.atEnd && !atCaret && (value.prose || !reviewed)) ||
				typeof boundary.stamp !== 'string' ||
				!/^[0-9a-f]{64}$/u.test(boundary.stamp)
			)
				// The field has the keyboard now, so only the text is left to go.
				return !boundary || (drawn && !atCaret)
					? refuse(undefined, unsent)
					: typeLive(true, unsent, focus ? (boundary as FocusedDraft) : undefined)
			const text = value.prose
				? joinDictation(value.text, atCaret ? { ...boundary, atEnd: true } : boundary)
				: value.text
			if (!text) return refuse(undefined, unsent)
			const prepare = this.host.prepareDraft
			// A drawn editor never falls back to the ordinary typing path.
			if (reviewed && !prepare) return refuse('voiceDraftUnavailable', unsent)
			// The next holder of the command takes it over.
			if (this.draft) this.draft.command = undefined
			this.reset()
			if (reviewed) {
				if (prepare)
					this.answerAs(
						command?.commandId,
						() =>
							void this.previewDraft(
								text,
								point,
								prepare,
								boundary.stamp,
								!value.prose || atCaret,
								terminal ? undefined : value.app,
								!boundary.atEnd,
								drawn && !terminal,
							),
						!unsent,
					)
				return
			}
			this.presentKey = key
			// After a press of the field the draft's task may still be refused: that is never answered as
			// failed, since the press went out.
			this.answerAs(
				command?.commandId,
				() =>
					this.offerTask(
						{ kind: 'task', task: draftTask },
						{ ...point, draft: { app: value.app, text, stamp: boundary.stamp } },
						true,
						this.lastTurn,
					),
				!unsent,
			)
		} catch (error) {
			refuse(draftIssue(error), unsent)
		}
	}

	/**
	 * The click, then its text: each one answered by the helper, never repeated. The text goes only to
	 * the window the click went to, or the one the focus check found, and only while its app is the one named.
	 */
	private async typeLive(
		id: string,
		value: { readonly app: string; readonly text: string },
		point: LiveScreenPoint,
		focused: boolean,
		/** Nothing of the draft has gone out before this, so a refusal ahead of any input here is answered. */
		unsent: boolean,
		key: string | undefined,
		refuse: (reason?: DraftRefusal | VoiceDraftRoute, unsent?: boolean, byPerson?: boolean) => void,
		/** Aborted once what was planned when the draft began was ended. */
		planned: AbortSignal,
		command?: TextCommand,
		/** What the focus check found, where one gave the field the keyboard. */
		found?: FocusedDraft,
	) {
		const input = this.host.liveInput
		const signal = this.draft?.controller.signal
		if (!input || !signal || this.draft?.id !== id) return refuse(undefined, unsent)
		// The field was verified for what was planned then: once the person acts, or anything else ends
		// that, nothing more of the draft goes out, and it is not asked for again.
		let going = planned
		const stops = this.personStops
		/** Whether it was the person who ended it, by what was read of them or what the engine names. */
		const byPerson = (cause?: string) =>
			PERSON_CAUSES.has(cause ?? '') ||
			this.personUsing ||
			this.personStops !== stops ||
			endedByPerson(going)
		const ended = () => {
			if (!going.aborted && !this.personUsing) return false
			const owned = this.draft?.id === id
			this.settleDraft(command, undefined, byPerson())
			if (owned) {
				this.reset()
				this.host.refresh()
			}
			return true
		}
		if (ended()) return
		// A draft is typed with nothing held, and not while a release is unconfirmed.
		if (this.lease !== undefined) {
			const letting = this.takeHolds()
			// Letting go for the draft's own sake ends nothing of the draft.
			going = this.nativeEpochStop.signal
			await letting
		}
		// A release on its way, a drop among them, lands first.
		await this.releasing
		if (this.unreleased !== undefined && (await this.sendRelease(this.unreleased)) === 'unknown')
			return refuse(undefined, unsent)
		if (this.draft?.id !== id) return refuse(undefined, unsent)
		if (ended()) return
		let window: LiveTextWindow | undefined
		if (focused && found) {
			// Without the window that was checked, the words could reach another one: they are not sent.
			if (!liveTextApp(value.app)) return refuse('voiceDraftInvalid', unsent)
			if (!liveWindowIds(found.hwnd, found.pid)) return refuse('voiceDraftClickUnbound', unsent)
			window = { hwnd: found.hwnd as number, pid: found.pid as number, app: value.app }
		}
		if (!focused) {
			// The text is held to the clicked window by the app's name, so the click runs only for a name the
			// engine can hold it to.
			if (!liveTextApp(value.app)) return refuse('voiceDraftInvalid', unsent)
			this.noteDraft('voiceDraftFallbackClick')
			let click: LiveInputReply
			try {
				click = await input(
					{
						kind: 'click',
						x: point.x,
						y: point.y,
						modifiers: [],
						expiresAt: Math.min(point.expiresAt, Date.now() + 4000),
					},
					AbortSignal.any([signal, going]),
				)
			} catch (error) {
				// Refused here before the engine was asked: nothing went out. Anything else may have.
				click =
					error instanceof LiveInputNotSent
						? { status: 'refused', cause: 'unsent' }
						: { status: 'uncertain' }
			}
			// Nothing went out, so the model hears that the step failed and may try another way.
			if (click.status === 'refused') {
				this.noteCheck(click.check)
				const theirs = byPerson(click.cause)
				return refuse(`voiceDraftClickRefused.${draftInputCause(click.cause)}`, unsent, theirs)
			}
			// A click that went out, or may have, makes every older picture and point stale.
			this.events?.retirePictures()
			// Focus is unknown: nothing is typed, nothing is answered and nothing is clicked again.
			if (click.status !== 'sent')
				return refuse(
					'voiceDraftClickUncertain',
					false,
					byPerson(click.status === 'uncertain' ? click.cause : undefined),
				)
			this.noteDraft('voiceDraftClickSent')
			// Without the window it went to, the text could reach another one: it is not sent.
			if (!liveWindowIds(click.hwnd, click.pid)) return refuse('voiceDraftClickUnbound')
			window = { hwnd: click.hwnd as number, pid: click.pid as number, app: value.app }
		}
		if (this.draft?.id !== id || signal.aborted)
			return this.settleDraft(command, undefined, byPerson())
		// The text depends on the field that has the keyboard, not on the picture any more. Once it goes
		// out, only its result says what is in that field, so an expiry does not take the draft away.
		clearTimeout(this.timer)
		if (window && !focused) {
			// A field takes the keyboard a moment after a click, as after a person's click.
			await pause(80, AbortSignal.any([signal, going])).catch(() => {})
			if (this.draft?.id !== id || signal.aborted)
				return this.settleDraft(command, undefined, byPerson())
		}
		if (ended()) return
		let typed: LiveInputReply
		try {
			typed = await input(
				{
					kind: 'text',
					text: value.text,
					modifiers: [],
					expiresAt: Date.now() + 4000,
					...(window ? { window } : {}),
				},
				AbortSignal.any([signal, going]),
			)
		} catch (error) {
			typed =
				error instanceof LiveInputNotSent
					? { status: 'refused', cause: 'unsent' }
					: { status: 'uncertain' }
		}
		// After a click that went out the field may have changed: an answer would invite that click again.
		if (typed.status === 'refused') {
			const theirs = byPerson(typed.cause)
			const nothing = focused && unsent
			return refuse(`voiceDraftTextRefused.${draftInputCause(typed.cause)}`, nothing, theirs)
		}
		const owns = this.draft?.id === id
		const shows = owns && this.host.available() && !this.host.working?.()
		// Words that may be in the field, in part or whole, are the person's to check, also when a stop or
		// something newer has taken the draft's place: then in the warning that stays until it is read.
		if (typed.status !== 'sent' && !shows) this.host.warned?.(draftUnverified)
		const theirs = byPerson(typed.status === 'uncertain' ? typed.cause : undefined)
		if (!owns) return this.settleDraft(command, undefined, theirs)
		this.host.turnIssue?.(typed.status === 'sent' ? 'voiceTextTyped' : 'voiceTextUncertain')
		// Text that may have stopped partway is never answered, so it is never typed again.
		this.settleDraft(command, typed.status === 'sent' ? 'succeeded' : undefined, theirs)
		this.presentKey = key
		this.acted()
		this.reset()
		if (typed.status !== 'sent' && shows) this.view = { running: false, error: draftUnverified }
		this.host.refresh()
	}

	/** Answers a draft's command. Without a status an input of it may have gone out: said as
	 * interrupted only where the person stopped it (`byPerson`). */
	private settleDraft(
		command: TextCommand | undefined,
		status?: 'succeeded' | 'failed',
		byPerson = false,
	) {
		if (!command || this.closed || command.sessionId !== this.sessionId) return
		if (!status) {
			this.noteDraft('voiceDraftUnanswered')
			return this.cutCommand(command, byPerson)
		}
		this.answerCommand(command, status)
		this.noteDraft(`voiceDraftAnswered.${status}`)
	}

	/** What the bar says of a draft that did not go in. With actions of its own, only what the person has
	 * to act on: a permission or the helper, a caret to place, and a press that may have gone out. The
	 * model has the result of the rest, and the cause is recorded. */
	private draftLine(reason: VoiceTurnIssue): string | undefined {
		if (
			this.automaticActions &&
			reason !== 'voiceDraftPermissions' &&
			reason !== 'voiceDraftHelper' &&
			reason !== 'voiceDraftBoundary' &&
			reason !== 'voiceDraftPressUncertain' &&
			reason !== 'voiceDraftClickUncertain'
		)
			return
		return draftRefusal(reason)
	}

	private noteDraft(word: VoiceDraftRoute | DraftRefusal) {
		try {
			this.host.draftRoute?.(word)
		} catch {
			// A diagnostic cannot change what the draft does.
		}
	}

	/** True when the words of the reply are what is now shown. */
	private showAnswer(
		value: Extract<LiveIntent, { kind: 'reply' | 'clarify' }>,
		previous?: string,
		/** It answers a question the person typed and waits for. */
		asked?: boolean,
	): boolean {
		const text = screenReply(value.kind === 'reply' ? value.text : value.question)
		const error = text && panelActionWarning(text, { observing: true })
		if (!text || error) {
			this.last = undefined
			// A claim nothing confirmed is left out, and what to check is said in its place. The person who
			// typed a question is told that it got no answer.
			this.view = error
				? { running: false, error }
				: asked
					? { running: false, error: 'Please ask again.' }
					: undefined
		} else if (value.kind === 'clarify') {
			this.last = undefined
			this.view = { running: false, result: text, replyId: randomUUID() }
		} else {
			const at = performance.now()
			// The service can return separate text commands for parts of one answer.
			const joined = previous && screenReply(`${previous} ${text}`)
			const result = joined || text
			const warning = joined && panelActionWarning(joined, { observing: true })
			if (warning) {
				this.last = undefined
				this.view = { running: false, error: warning }
			} else {
				this.last = { at, text: result, turn: this.startedTurn }
				this.view = { running: false, result, replyId: randomUUID() }
				this.host.completed(result)
			}
		}
		return !!this.view?.result
	}
	/** A draft never enters a prompt or the tool queue.
	 * The native grant takes over from the picture only after verifying its target. */
	private previewDraft(
		text: string,
		point: LiveScreenPoint,
		prepare: NonNullable<Output['prepareDraft']>,
		stamp?: string,
		literal = false,
		app?: string,
		beforeContent = false,
		drawnEditor = false,
	) {
		return this.previewEdit(
			app ?? 'Terminal',
			point,
			(signal) => {
				if (!stamp) return prepare(text, point, signal)
				if (app) return prepare(text, point, signal, stamp, literal || undefined, app)
				return literal
					? prepare(text, point, signal, stamp, true)
					: prepare(text, point, signal, stamp)
			},
			text,
			beforeContent,
			drawnEditor,
		)
	}
	private async previewEdit(
		app: string,
		point: LiveScreenPoint,
		prepare: (signal: AbortSignal) => Promise<DraftPermit | ClearPermit>,
		text?: string,
		/** Known content or a placeholder follows the caret: this is not an append. */
		beforeContent = false,
		/** An editor the application draws itself, which only Full access writes into here. */
		drawnEditor = false,
	) {
		const command = this.answeringCommand
		this.reset()
		this.last = undefined
		const controller = new AbortController()
		const id = `voice-proposal:${randomUUID()}`
		this.draft = {
			id,
			controller,
			expires: performance.now() + 18000,
			...(command ? { command } : {}),
		}
		this.timer = setTimeout(() => {
			if (this.draft?.id !== id) return
			this.releaseHeld('stale_context')
			this.skip()
		}, 18000)
		this.view = {
			running: true,
			step: text === undefined ? 'Checking draft…' : `Checking ${app}…`,
		}
		this.host.refresh()
		try {
			this.host.draftStage?.('voiceDraftChecking')
			const permit = await prepare(controller.signal)
			if (this.draft?.id !== id) {
				await permit.close()
				return
			}
			this.draft.permit = permit
			if (
				!selectionCurrent(point) ||
				!this.draftCurrent(id) ||
				'clear' in permit !== (text === undefined)
			)
				throw new Error()
			// Full access asks only before sending, deleting and paying: text that is only
			// put into a drawn editor goes in with no question first.
			if (drawnEditor && this.automaticActions) return this.writeDraft(id)
			this.host.draftStage?.('voiceDraftReview')
			// Clearing a field deletes what is in it.
			if ('clear' in permit) this.draft.places = [point]
			this.raiseCard(
				'clear' in permit
					? {
							id,
							title: `Clear the entire focused field in ${app}?`,
							detail: `Remove all ${permit.characters} characters from this field. Nothing will be sent.`,
							once: false,
							provider: { allow: 'Clear draft', keep: 'Keep draft' },
						}
					: {
							id,
							title: beforeContent
								? `Insert at the caret in ${app}, before existing content or placeholder, without sending?`
								: `Insert into ${app} without sending?`,
							detail: JSON.stringify(text),
							once: false,
							provider: { allow: 'Insert draft', keep: 'Dismiss' },
						},
			)
			this.host.refresh()
		} catch (error) {
			if (this.draft?.id !== id) return
			const reason = selectionCurrent(point) ? draftIssue(error) : 'voiceDraftStale'
			this.host.turnIssue?.(reason)
			this.reset()
			const line = this.draftLine(reason)
			if (line)
				this.view = {
					running: false,
					error:
						text === undefined ? 'I couldn’t verify the focused draft. Nothing was cleared.' : line,
				}
			this.host.refresh()
		}
	}
	private draftCurrent(id: string) {
		return (
			this.draft?.id === id &&
			!this.closed &&
			!this.draft.controller.signal.aborted &&
			performance.now() < this.draft.expires &&
			this.host.available() &&
			!this.host.working?.() &&
			!this.host.targetIssue?.()
		)
	}
	private async applyDraft(id: string, permit: DraftPermit | ClearPermit, signal: AbortSignal) {
		const clearing = 'clear' in permit
		const command = this.draft?.id === id ? this.draft.command : undefined
		if (this.draft?.id === id) this.draft.command = undefined
		const stops = this.personStops
		let verified = false
		try {
			if (this.draftCurrent(id))
				verified = await (clearing ? permit.clear(signal) : permit.insert(signal))
		} catch {
			// Never retry after an uncertain native delivery.
		} finally {
			await permit.close().catch(() => {})
		}
		if (verified) this.answerCommand(command, 'succeeded')
		else this.cutCommand(command, this.personStops !== stops)
		if (this.draft?.id !== id) return
		this.reset()
		this.host.draftStage?.(verified ? 'voiceDraftVerified' : 'voiceDraftUnverified')
		if (verified) {
			this.search = undefined
			this.ownEffect()
		}
		this.view = verified
			? {
					running: false,
					result: clearing
						? 'Draft cleared. Nothing was sent.'
						: 'Draft inserted. Nothing was sent.',
					replyId: randomUUID(),
				}
			: {
					running: false,
					error: clearing
						? 'I couldn’t confirm the clear. Check the field before trying again.'
						: 'I couldn’t verify the draft. Check the message before trying again.',
				}
		this.host.refresh()
	}
	/** Uses the draft's grant, once. */
	private writeDraft(id: string) {
		const draft = this.draft
		if (draft?.id !== id || !draft.permit) return
		const permit = draft.permit
		draft.permit = undefined
		draft.applying = true
		this.view = {
			running: true,
			step: 'clear' in permit ? 'Clearing draft…' : 'Inserting draft…',
		}
		this.host.refresh()
		void this.applyDraft(id, permit, draft.controller.signal)
	}
	takeProposal(id: string, allow: boolean) {
		const draft = this.draft
		if (draft?.id === id) {
			if (this.view?.approval?.id !== id || !draft.permit) return
			if (allow !== true || !this.draftCurrent(id)) return this.skip()
			return this.writeDraft(id)
		}
		const offer = this.proposal
		if (!offer || offer.id !== id) return
		// The model's own key or click waits in its turn and goes on from there.
		if (offer.settle) {
			this.settleCard(allow === true ? 'yes' : 'no')
			return this.clearPresentation()
		}
		const command = offer.command
		this.approved = undefined
		// Approved, its command goes with it; dismissed, the person stopped it.
		if (allow === true) offer.command = undefined
		else this.releaseHeld('user_input')
		this.skip()
		if (allow !== true) return
		const { seen, personActs } = offer
		if (this.host.available() && !this.usedSince(personActs)) {
			const point = offer.renew ? offer.renew() : offer.point
			if (!offer.point || (point && selectionCurrent(point))) {
				this.approved = command
				// What is there is looked at once more before it goes on.
				if (seen)
					return {
						task: offer.task,
						...(point ? { point } : {}),
						still: () => this.pressedStill(seen, point, command, personActs),
					}
				if (!point) return offer.task
				if (command) this.unrunClicks.delete(command.commandId)
				return { task: offer.task, point }
			}
		}
		if (command?.inputSent) this.cutCommand(command)
		else if (command) this.answerSkip(command.commandId)
	}

	/** They used the computer since a question about a send, a delete or a payment went up, beyond the
	 * one click that answered it: what it was about may not be there any more. */
	private usedSince(personActs: number | undefined) {
		return personActs !== undefined && this.personActs - personActs > 1
	}

	/** The command the person allowed cannot run: it is answered as one that did not. */
	dropApproved() {
		const command = this.takeApprovedCommand()
		if (command?.inputSent) this.cutCommand(command)
		else if (command) this.answerSkip(command.commandId)
	}

	/** A yes for a named press goes on only where what was there as it was asked is there still. Where
	 * it is not, the command is answered here. */
	private async pressedStill(
		seen: Promise<LiveTargetAbout | undefined>,
		point: LiveScreenPoint | undefined,
		command: TextCommand | undefined,
		personActs: number | undefined,
	) {
		const stops = this.personStops
		const drops = this.drops
		const look = () => this.describeTarget(point, this.nativeStop.signal)
		const same = await this.stillThere({ about: await seen, look }, undefined)
		if (
			same &&
			!this.closed &&
			!this.events?.checking &&
			!this.usedSince(personActs) &&
			this.personStops === stops &&
			this.drops === drops
		) {
			// Without a place a task is handed on, and no click of it is waited for.
			if (command && point) this.unrunClicks.delete(command.commandId)
			return true
		}
		if (this.personStops !== stops) this.cutCommand(command, true)
		else if (command?.inputSent) this.cutCommand(command)
		else if (command) this.answerSkip(command.commandId)
		return false
	}
	private reset() {
		this.discardBoundary(true)
		this.releaseHeld()
		this.clearNotice()
		this.drawingRevision++
		this.voiceNote = undefined
		if (this.proposal || this.draft) clearTimeout(this.timer)
		this.draft?.controller.abort()
		void this.draft?.permit?.close().catch(() => {})
		this.draft = undefined
		// A key or click that still waits on the card is told that something else took its place.
		this.settleCard('gone')
		this.proposal = undefined
		this.asked = undefined
		this.view = undefined
	}
	skip() {
		if (this.question) return this.endQuestion('voiceQuestionSkipped')
		this.releaseHeld('user_input')
		this.consumeTurn()
		this.events?.discardActive('user_input')
		this.clearPresentation()
	}
	private clearPresentation() {
		this.reset()
		this.last = undefined
		this.host.refresh()
	}
	private fail(reason: ScreenVoiceFailure, resetsAt?: number) {
		if (this.closed) return
		const wasShowing = this.view !== undefined || this.block !== undefined
		this.close()
		if (wasShowing) this.host.refresh()
		if (resetsAt === undefined) this.host.failed(reason)
		else this.host.failed(reason, resetsAt)
	}
	/** A command that never ran is answered like this: skipped with stale_context
	 * when its picture was not current, otherwise failed with the code that says why (see `TextSkip`).
	 * Nothing ran, so a resend cannot repeat an action. While the person is still speaking the answer
	 * waits for quiet, so the resend comes with the finished utterance and a current picture. */
	private skipCommand(id: string | undefined, answer: TextSkip = 'stale_context') {
		if (!id || this.closed || !this.host.clickResult) return
		if (this.answeredCommands.has(id) || this.heldSkips.some((held) => held.id === id)) return
		// Stopped by the person or the reply: nothing to wait for, since it is not asked for again.
		if (!this.speaking || answer === 'user_input') return this.answerSkip(id, answer)
		if (this.heldSkips.length >= MAX_HELD_SKIPS) {
			const oldest = this.heldSkips.shift()
			if (oldest && this.answerSkip(oldest.id)) this.heldIssue('skipDropped')
		}
		this.heldSkips.push({ id, answer })
		this.heldIssue('skipHeld')
		this.skipTimer ??= setTimeout(() => this.flushHeldWhenIdle(), SKIP_HOLD_MS)
	}
	/** Held answers go out only while no newer command is streaming; the wait is retried, not stretched. */
	private flushHeldWhenIdle(tries = 1) {
		this.skipTimer = undefined
		if (this.events && !this.events.idle && tries < MAX_SKIP_WAITS) {
			this.skipTimer = setTimeout(() => this.flushHeldWhenIdle(tries + 1), SKIP_HOLD_MS)
			return
		}
		// A command that streams this long has replaced what was held.
		if (this.events && !this.events.idle) return this.supersedeHeldSkips()
		this.flushSkips()
	}
	/** A newer command replaced these: each is answered as stale, as nothing of it ran. */
	private supersedeHeldSkips() {
		clearTimeout(this.skipTimer)
		this.skipTimer = undefined
		const held = this.heldSkips
		this.heldSkips = []
		for (const { id } of held) if (this.answerSkip(id)) this.heldIssue('skipDropped')
	}
	private flushSkips() {
		clearTimeout(this.skipTimer)
		this.skipTimer = undefined
		const held = this.heldSkips
		this.heldSkips = []
		for (const { id, answer } of held)
			if (this.answerSkip(id, answer)) this.heldIssue('skipFlushed')
	}
	private heldIssue(word: HeldSkipIssue) {
		try {
			this.host.issue?.(word)
		} catch {
			// A diagnostic cannot change which answer goes out.
		}
	}
	/** A command about a task of the service's own memory: nothing on the screen is done for it, so
	 * it takes no turn and what comes after it still runs. A task the memory does not hold is one the
	 * command cannot be run for. */
	private answerTask(id: string, known: boolean) {
		const sessionId = this.sessionId
		if (!sessionId || this.closed) return
		if (known) this.retireBlocked()
		this.sendAnswer({
			sessionId,
			commandId: id,
			...(known
				? { status: 'succeeded' as const, timestamp: monotonicSeconds() }
				: { status: 'failed' as const, code: 'invalid_command' as const }),
			held: this.keyboard.names(),
		})
	}
	/** True when the answer went out. */
	private answerSkip(id: string, answer: TextSkip = 'stale_context') {
		const sessionId = this.sessionId
		if (!sessionId || this.closed || this.answeredCommands.has(id)) return false
		this.host.turnIssue?.(
			answer === 'stale_context'
				? 'voiceTextSkipped'
				: answer === 'invalid_command'
					? 'voiceTextInvalid'
					: 'voiceTextRefused',
		)
		this.sendAnswer({
			sessionId,
			commandId: id,
			status:
				answer === 'stale_context' ? 'skipped' : answer === 'user_input' ? 'interrupted' : 'failed',
			code: answer,
		})
		return true
	}

	/** The lease to renew, while the helper has something down for this session. */
	get holdLease(): number | undefined {
		return this.keyboard.empty && !this.button ? undefined : this.lease
	}

	/** What the helper says this lease still holds. Once it let something go on its own, nothing planned
	 * with that held runs: without it a key is another key, and a move is no drag. */
	heldNow(lease: number, held: LiveHeld) {
		const button = !!this.button && !held.button
		const keys = !this.keyboard.empty && !held.keys
		if (this.lease !== lease || held.lost === undefined || !(button || keys)) return
		this.lost = true
		// Their key or button, or their pointer on a held button. Anything else was not their doing.
		const person = held.lost === 'input' || held.lost === 'pointer'
		this.lostToPerson = person
		if (button) {
			this.button = undefined
			this.liftedDrag = dragLifted(held.lost)
			this.host.buttonUp?.()
		}
		this.endPlanned(person ? 'interrupted' : 'stale')
		this.holdLost(true, person)
		// Keys the helper still holds stay, and the next answer names them.
		if (!held.keys && !this.button) void this.letGo()
	}

	/** Something that was to be held is not. What was planned with it held, the command still arriving
	 * and every older picture among them, would be other input without it. `stopped`: it was taken from
	 * the model. A hold or a command that failed stops nothing: the answer says what is held. */
	private holdLost(stopped = false, byPerson = false) {
		this.events?.interrupt(byPerson)
		this.events?.retirePictures()
		if (stopped) this.events?.stopped()
		else this.events?.endPlanned()
	}

	/** Lets go of everything held, here and in the helper. Nothing is checked: letting go is always
	 * right. `drop`: the model asked for this release, so a dragged button comes up where it is. */
	private letGo(drop = false): Promise<LetGo> {
		this.keyboard.release()
		this.button = undefined
		// A drop is checked for a while after it was asked for: anything that lets go meanwhile takes it
		// back.
		const lease = this.lease ?? (drop ? undefined : this.dropping)
		if (lease === undefined)
			return this.releasing ?? Promise.resolve(this.unreleased === undefined ? 'done' : 'unknown')
		this.lease = undefined
		return this.sendRelease(lease, drop)
	}

	/** Names the lease, so that one that arrives late lifts nothing held since, by this session or
	 * another. */
	private sendRelease(lease: number, drop = false): Promise<LetGo> {
		const input = this.host.liveInput
		if (!input) return Promise.resolve('done')
		if (drop) this.dropping = lease
		else if (this.dropping === lease) this.dropping = undefined
		const settled = (went: LetGo) => {
			if (drop && this.dropping === lease) this.dropping = undefined
			if (went === 'unknown') this.unreleased = lease
			else if (this.unreleased === lease) this.unreleased = undefined
			return went
		}
		const release: Promise<LetGo> = input(
			{
				kind: 'release',
				lease,
				...(drop ? { drop } : {}),
				modifiers: [],
				expiresAt: Date.now() + 4000,
			},
			// Nothing stops a release, the end of the session least of all.
			new AbortController().signal,
		)
			.then(
				(reply) => {
					if (reply.status !== 'sent') return settled('unknown')
					// Their key or button, or their pointer on a held button.
					if (reply.lost === 'input' || reply.lost === 'pointer') this.takenLease = lease
					// Why the engine lifted the button: the release that asks, now or next, is told.
					this.liftedDrag = dragLifted(reply.lost) ?? this.liftedDrag
					return settled(reply.lost === undefined ? 'done' : 'lost')
				},
				() => settled('unknown'),
			)
			.finally(() => {
				if (this.releasing === release) this.releasing = undefined
			})
		this.releasing = release
		return release
	}

	/** Something other than the model's own commands takes the keyboard or the screen over: as when the
	 * helper lets go on its own, nothing planned with a hold, one still on its way down too, runs
	 * without it. */
	private takeHolds(): Promise<LetGo> {
		if (this.lease !== undefined) {
			this.endPlanned('stale')
			this.holdLost(true)
		}
		return this.letGo()
	}

	/** The one end of what was planned, whatever ends it: nothing queued runs any more, and nothing
	 * planned before that only arrives later does either. */
	private endPlanned(why: Ended) {
		this.inputStartsOver()
		this.events?.endPlanned()
		this.events?.endDrag()
		this.refusedDrag = undefined
		this.nativeEpoch++
		this.nativeEpochStop.abort(why)
		this.nativeEpochStop = new AbortController()
	}

	/** Nothing queued from before runs, and what is held is let go. */
	private endCommands(why: Ended) {
		this.endPlanned(why)
		void this.letGo()
	}

	/** Nothing queued from before runs, and what is held is let go. `interrupted` is for the person's
	 * own input; whatever else ends it leaves commands to be answered as stale. */
	private endNativeEpoch(why: Ended = 'interrupted') {
		this.endCommands(why)
		// A stroke under way ends where it is, and every tool starts again.
		this.ink.reset()
		this.host.stopInk?.()
	}

	/** Answers one native command in the service's shape. True when it succeeded. */
	private answerNative(
		id: string,
		status: ScreenClickResult['status'],
		code?: ScreenClickResult['code'],
		output?: string,
		/** The command is of what was ended, and what is held went down since: it stays. */
		keep = false,
	): boolean {
		// Whatever does not succeed lets go of the held keys, so that no later input carries them by
		// surprise. The result says so, as it lists what is still held.
		if (status !== 'succeeded' && !keep) {
			if (!this.keyboard.empty || this.button) this.holdLost()
			void this.letGo()
		}
		const sessionId = this.sessionId
		if (!sessionId || this.closed) return status === 'succeeded'
		// Only a command that ran is a reply to what the person said.
		if (status === 'succeeded') {
			const plannedAt = this.events?.plannedAt(id)
			this.replied(plannedAt)
			this.host.acted?.(plannedAt)
		}
		const told = [...this.drawingNotes, ...(output ? [output] : [])].join(' ')
		this.drawingNotes = []
		this.sendAnswer({
			sessionId,
			commandId: id,
			status,
			...(status === 'succeeded'
				? { timestamp: monotonicSeconds() }
				: { code: code ?? 'execution_failed' }),
			...(told ? { output: told } : {}),
			// The sentence alone: a note names places on the screen and is not a reason.
			...(status === 'failed' && output ? { reason: output } : {}),
			held: this.keyboard.names(),
		})
		return status === 'succeeded'
	}

	/** Whether what is held is not this command's to let go of: it went down after what the command is
	 * of was ended. A release is left out only where that is sure: it was taken in before the end, or its
	 * picture is from before it and what is held is known to be from after. One that cannot be matched
	 * with what is held lets it go, and drops nothing. */
	private sparesHold(id: string, epoch: number, type: unknown): boolean {
		if (this.lease === undefined || this.leaseEpoch !== this.nativeEpoch) return false
		if (epoch !== this.nativeEpoch) return epoch !== this.allowedByHand
		return type === 'computer.release'
			? this.leaseNewer && this.events?.datedNoLaterThan(id, this.leaseFloor) === true
			: this.events?.plannedBeforeEnd(id) === true
	}

	/** Native commands run one after another, after any click or task they follow. Once one of a packet
	 * does not succeed, the rest of it does not run, so that nothing acts on a state the model did not
	 * expect; nor does what a later packet brings with the end of a command begun in it. */
	private runNative(commands: readonly NativeReady[], run: NativeRun) {
		// A typed question only reads the screen: nothing of its reply runs.
		if (this.lateQuestion) {
			run.broken = true
			for (const command of commands) {
				if (command.refused) continue
				const { id } = command
				this.settleMove(command, false)
				const keep = this.sparesHold(id, this.nativeEpoch, command.command.type)
				this.answerNative(id, 'failed', 'invalid_command', undefined, keep)
			}
			return
		}
		// The same key or click again while its question stands would be made twice on one yes. It does
		// not take the card's place either.
		const others = commands.filter(({ id, command, pointer }) => {
			const parsed = parseNativeCommand(command)
			if (!parsed || 'invalid' in parsed) return true
			if (!this.proposal?.settle) {
				if (!this.passesCard(parsed, id)) return true
				this.repeats.set(id, ASKING)
				return false
			}
			// A move that stays on the spot makes no other click of the next one.
			const spot = this.askedSpot
			if (parsed.type === 'move')
				this.movedSinceAsked = !(spot && pointer?.x === spot.x && pointer.y === spot.y)
			if (pressed(parsed) !== this.askedPress) return true
			if (parsed.type === 'click' && this.movedSinceAsked) return true
			this.repeats.set(id, ASKED_ONCE)
			return false
		})
		this.replaceCard(others)
		const epoch = this.nativeEpoch
		const stop = this.nativeEpochStop.signal
		const packet: NativePacket = {
			run,
			scene: this.sceneRevision,
			typed: this.typedRequests,
			untaken: this.untaken.size > 0,
			at: performance.now(),
		}
		const askedAt = packet.at
		// The first command of its message that does not run also ends what later messages planned on it,
		// and so does a click or drag that is not made (`aimed`), also where its run had already broken.
		// `covered`: what was ended before it came already says so, except of where the keyboard is
		// after a click or drag.
		const breakRun = (covered = false, aimed = false) => {
			if (!covered) {
				if (aimed || !run.broken) this.events?.commandFailed(askedAt)
			} else if (aimed) this.events?.aimMissed()
			run.broken = true
		}
		for (const [index, command] of commands.entries()) {
			const { refused } = command
			if (refused) {
				// In its turn, so that what came before it still runs.
				this.nativeChain = this.nativeChain.then(() => {
					// What cut it off has ended what was planned: it ends nothing asked since.
					breakRun(command.covered === true)
					if (refused === 'stale_context') run.outdated = true
				})
				continue
			}
			// A move that another command of its packet goes on from is only where that one starts.
			const passing = POINTS.has(String(commands[index + 1]?.command.type))
			const aimed =
				command.command.type === 'computer.click' || command.command.type === 'computer.drag'
			const does = command.command.type
			this.queuedNative.set(
				command.id,
				command.typing || does === 'computer.type'
					? 'type'
					: does === 'computer.sleep' || does === 'computer.wait'
						? 'pause'
						: 'other',
			)
			this.nativeChain = this.nativeChain
				.then(async () => {
					// Before anything is decided of typing, so that it is judged by the picture it names.
					if (command.typing) await this.pictureNamed(command.id, command.typing, stop)
					// Words held for a check can end while it is open: what follows them waits for it too.
					if (this.events?.checking) await this.checkOver(stop)
					this.queuedNative.delete(command.id)
					// Asked before it is answered: what was ended before it came left nothing that rests on it.
					const before =
						epoch !== this.nativeEpoch || this.events?.plannedBeforeEnd(command.id) === true
					if (this.cancelledNative.delete(command.id)) {
						// The service took it back. What came with it was planned on it having run: a
						// shortcut without its held key is another key, and text after a click that was not
						// made goes to another field.
						breakRun(before, aimed)
						this.noteFailedDrag(command)
						// A later reply may have been planned with it held, as after a hold that failed.
						if (command.command.type === 'computer.hold' && !before) this.holdLost()
						this.settleMove(command, false)
						// The button of its own drag does not stay down for a leg that was taken back.
						const keep =
							!(command.drag !== undefined && command.drag === this.button?.drag) &&
							this.sparesHold(command.id, epoch, command.command.type)
						this.host.turnIssue?.('voiceServiceCancelled')
						this.answerNative(command.id, 'skipped', 'stale_context', undefined, keep)
						return
					}
					const { type, name } = command.command
					// A drag whose press or move did not succeed: what comes with it, in this message or a later
					// one, was planned on it having happened.
					const failedDrag = command.drag !== undefined && command.drag === this.refusedDrag
					if (failedDrag) run.broken = true
					this.shortcutSent = undefined
					this.waitedOut = false
					this.floorSkipped = false
					this.missSkipped = false
					this.nativeRunning++
					const done = await this.executeNative(command, epoch, stop, packet, passing).finally(
						() => {
							this.nativeRunning--
							this.running = undefined
							// Also one that threw: whoever waits for its words is not left waiting.
							if (this.typingOut === command.id) this.textEnded()
						},
					)
					if (this.waitedOut) run.outdated = true
					// A new request was heard while these words went out: nothing that follows them runs.
					if (this.spared === command.id) {
						this.spared = undefined
						run.outdated = true
						breakRun()
					}
					this.settleMove(command, done && epoch === this.nativeEpoch)
					if (!done) {
						// A key press held back only for a missed task says nothing of the rest, each of which is
						// judged on its own. Words or a held key do: a return after words that are not there, or a
						// click without its modifier, is other input. The shortcut already refuses all that was
						// planned before it: what was planned on the screen after it is not dropped for this skip.
						// Nothing in a later message rests on the model's end of its work or of the session.
						if (type === 'computer.stop' || type === 'computer.hangup') run.broken = true
						else if (!this.missSkipped || type !== 'computer.press')
							breakRun(before || this.missSkipped || (this.floorSkipped && !aimed), aimed)
						this.noteFailedDrag(command)
						// A later reply may have been planned with it held. One skipped for a missed task never
						// went down.
						if (
							type === 'computer.hold' &&
							!before &&
							!this.missSkipped &&
							epoch === this.nativeEpoch
						)
							this.holdLost()
					}
					// Its release succeeds all the same, and nothing after it runs either.
					if (failedDrag && type === 'computer.release') {
						this.refusedDrag = undefined
						breakRun(before)
					}
					// What the model types after the system search opened goes into it. Another desktop shows other
					// windows, and after a search that did not open its words would go to the app behind it.
					// One that an interruption or the person kept from going out changed nothing, nor did one
					// after which the desktop is surely as it was: what the next reply plans stays good.
					const unchanged =
						this.shortcutStayed === command.id ||
						((stop.aborted || run.outdated) && this.shortcutSent !== command.id)
					if (type === 'computer.hotkey' && !(done && name === 'spotlight') && !unchanged)
						this.events?.shortcutChanged()
				})
				.catch(() => {
					breakRun(false, aimed)
					this.settleMove(command, false)
					// What went wrong may have come after its input: never said to be unrun.
					const keep = this.sparesHold(command.id, epoch, command.command.type)
					this.answerNative(command.id, 'failed', 'execution_failed', MAY_HAVE_GONE_OUT, keep)
				})
		}
	}

	private settleMove({ command, pointer }: NativeReady, ran: boolean) {
		if (pointer && command.type === 'computer.move') this.events?.moveAnswered(pointer, ran)
	}

	private noteFailedDrag({ command, drag }: NativeReady) {
		if (drag === undefined) return
		if (command.type === 'computer.drag' || command.type === 'computer.move')
			this.refusedDrag = drag
	}

	/** True when the command succeeded. */
	private async executeNative(
		{ id, command, pointer: planned, picture, drag: during, typing, blind, behind }: NativeReady,
		epoch: number,
		stop: AbortSignal,
		packet: NativePacket,
		passing: boolean,
	): Promise<boolean> {
		const signal = this.nativeStop.signal
		const pointer = this.events?.reached(planned)
		const answer = (
			status: ScreenClickResult['status'],
			code?: ScreenClickResult['code'],
			output?: string,
		) => this.answerNative(id, status, code, output, this.sparesHold(id, epoch, command.type))
		const parsed = parseNativeCommand(command)
		// A text command that could not be read takes its turn here to fail: it is counted as the text it
		// was, beside the cause already noted of it.
		if (!parsed || 'invalid' in parsed)
			this.host.turnIssue?.(
				command.type === SCREEN_TEXT_COMMAND ? 'voiceTextInvalid' : 'voiceNativeInvalid',
			)
		const unsent = (...result: Parameters<typeof answer>) => {
			if (
				parsed &&
				!('invalid' in parsed) &&
				(parsed.type === 'press' ||
					parsed.type === 'hotkey' ||
					parsed.type === 'scroll' ||
					parsed.type === 'click' ||
					parsed.type === 'drag')
			)
				this.noteNative(parsed.type, 'Unsent')
			return answer(...result)
		}
		// A drawing sends no input, so a held button does not stop it.
		if (
			parsed &&
			!('invalid' in parsed) &&
			(parsed.type === 'draw' || parsed.type === 'clearDrawings' || parsed.type === 'ink')
		) {
			const current = () =>
				epoch === this.nativeEpoch && !stop.aborted && !signal.aborted && !this.closed
			if (!current()) {
				const [status, code] = nativeStopped(stop)
				return answer(status, code)
			}
			if (this.events?.plannedBeforeEnd(id)) {
				packet.run.outdated = true
				return answer('skipped', 'stale_context')
			}
			if (packet.run.broken) return answer('failed', 'execution_failed')
			if (parsed.type === 'clearDrawings') {
				this.ink.reset()
				this.host.clearDrawings?.()
				return answer('succeeded')
			}
			if (parsed.type === 'ink') {
				if (!picture || !this.host.ink) return answer('failed', 'execution_failed')
				const ops = this.ink.commit(id, parsed.ink, picture)
				if ('invalid' in ops) return answer('failed', 'invalid_command', ops.invalid)
				const drawn = !ops.length || (await this.host.ink(ops, current)) === true
				this.host.turnIssue?.(drawn ? 'voiceDrawn' : 'voiceDrawFailed')
				if (drawn) return answer('succeeded')
				// Words that were not written do not stay as they arrived either.
				if (parsed.ink.tool === 'text1') this.putInk([{ kind: 'drop', key: id }])
				if (current()) return answer('failed', 'execution_failed')
				const [status, code] = nativeStopped(stop)
				return answer(status, code)
			}
			// Its panel is gone, so it is not put up again on nothing. The result says it was closed.
			if (this.closedLabels.delete(id)) return answer('succeeded')
			const takes = this.previews.has(id) ? previewKey(id) : undefined
			const shown =
				!!picture &&
				(await (takes
					? this.host.draw?.(parsed.drawing, picture, current, takes)
					: this.host.draw?.(parsed.drawing, picture, current))) === true
			this.host.turnIssue?.(shown ? 'voiceDrawn' : 'voiceDrawFailed')
			return shown ? answer('succeeded') : answer('failed', 'execution_failed')
		}
		const broken = packet.run.broken
		if (!parsed || 'invalid' in parsed) {
			// Ink, and input that asks for what it would not get, say what is wrong, so that the next one
			// can be put right.
			const told =
				command.type === 'computer.ink' ||
				parsed?.invalid === MISAIMED ||
				parsed?.invalid === UNASKABLE
			return answer('failed', 'invalid_command', told ? parsed?.invalid : undefined)
		}
		const interrupted = () => epoch !== this.nativeEpoch || stop.aborted
		const stopped = () => {
			const [status, code] = nativeStopped(stop)
			return answer(status, code)
		}
		// Nothing is sent for it, so a command of its packet that did not run does not hold it back.
		// Overtaken by a check, a card, a typed request or what ended the rest, it is answered as stale.
		if (parsed.type === 'stop') {
			const overtaken = () =>
				interrupted() ||
				signal.aborted ||
				packet.run.outdated ||
				this.events?.plannedBeforeEnd(id) ||
				this.events?.checking ||
				this.question ||
				this.cardStanding() ||
				this.typedSince(packet) ||
				this.overtaken.has(id) ||
				// Asked something new since it came, or planned on a picture from before their words.
				(this.events?.begunAt ?? 0) > packet.at ||
				(this.events?.plannedAt(id) ?? Number.POSITIVE_INFINITY) < (this.events?.requestedAt ?? 0)
			if (overtaken()) return answer('skipped', 'stale_context')
			// Held keys and buttons come up before the answer says so. A drag ends where it began.
			this.events?.endDrag()
			this.refusedDrag = undefined
			await this.letGo()
			if (this.unreleased !== undefined && (await this.sendRelease(this.unreleased)) === 'unknown')
				return answer('failed', 'execution_failed')
			// A check or their words can have come while the release was on its way.
			if (overtaken()) return answer('skipped', 'stale_context')
			this.inputStartsOver()
			const done = answer('succeeded')
			this.host.turnIssue?.('voiceStop')
			// The work is over only where nothing waits or is arriving, no task works and the person is
			// not writing.
			if (
				!this.queuedNative.size &&
				this.events?.idle !== false &&
				!this.host.working?.() &&
				!this.host.typing?.()
			)
				this.host.workFinished?.()
			return done
		}
		// Letting go always succeeds, even after an interruption or with nothing held.
		if (parsed.type === 'release') {
			const late =
				epoch !== this.nativeEpoch || stop.aborted || this.events?.plannedBeforeEnd(id) === true
			// What was surely held only after this was planned is not its to let go of.
			if (this.sparesHold(id, epoch, command.type)) {
				packet.run.outdated = true
				return stop.aborted ? stopped() : unsent('skipped', 'stale_context')
			}
			const dragged = !!this.button
			const taken = this.lostToPerson
			const lease = this.lease ?? this.dropping
			// The model's release drops only as part of what runs now, which a typed question is not: none of
			// its moves ran. Otherwise the button comes up where it went down, which is always right.
			const drop = dragged && !late && !packet.run.broken && !blind && !this.question
			const lost = this.lost
			const lifted = this.liftedDrag
			this.lost = false
			this.lostToPerson = false
			this.liftedDrag = undefined
			const sentAt = performance.now()
			const went = await this.letGo(drop)
			// Why the engine lifted it, seen before this release or by it.
			const why = lifted ?? this.liftedDrag
			this.liftedDrag = undefined
			// The release itself can say that the person had taken over, and they can stop it on its way.
			const theirs =
				taken ||
				(went === 'lost' && lease !== undefined && this.takenLease === lease) ||
				endedByPerson(stop)
			const done = went === 'done' && !lost && (drop || !dragged)
			// A drop that did not happen as asked: the command the model already sends was planned on it, and
			// so was everything queued. Both end, so that what it sends next can begin.
			// Not while a question is answered: what is arriving then is its answer.
			if (!done && (dragged || lost) && !this.question) this.events?.interrupt(theirs)
			if (dragged && !done) this.endPlanned('stale')
			// What the button did shows in the next picture.
			if (dragged) this.ownEffect(true)
			if (done && lease !== undefined) this.inputWent(sentAt)
			// The helper cannot see the app take a drop, so the model is never told that it did.
			if (done)
				return answer(
					'succeeded',
					undefined,
					dragged
						? 'The button came up at the destination. Whether the app took the drop is not certain: check the next picture.'
						: undefined,
				)
			// What is still down, or where a drag ended, is not as asked: nothing that follows it runs.
			const [status, code] = theirs
				? (['interrupted', 'user_input'] as const)
				: (['failed', 'execution_failed'] as const)
			return answer(
				status,
				code,
				dragged && (went === 'lost' || (went === 'done' && !drop))
					? (why ?? 'Nothing was dropped: the button came up where the drag started.')
					: dragged && went === 'unknown'
						? 'The drop may or may not have happened: check the next picture.'
						: theirs
							? undefined
							: (why ??
								'What was held had been let go before this release: check the next picture.'),
			)
		}
		if (interrupted() || signal.aborted) return stopped()
		// Words the person typed that the model did not have are not closed over: the session goes on,
		// and it hangs up again if it still means to.
		if (parsed.type === 'hangup' && (this.typedSince(packet) || this.overtaken.has(id)))
			return answer('skipped', 'stale_context')
		if (broken) {
			// Words that follow what did not run are answered once their command has ended, like any.
			await typing?.ended(AbortSignal.any([signal, stop]))
			if (this.closed) return false
			if (interrupted() || signal.aborted) return stopped()
			return packet.run.outdated
				? unsent('skipped', 'stale_context')
				: unsent('failed', 'execution_failed')
		}
		// A move places the session's pointer and a hold changes what the next input means, so both are
		// admitted as the input itself is. Letting go is not.
		const takesPart =
			parsed.type === 'move' || parsed.type === 'hold' || SENDS_INPUT.has(parsed.type)
		const refused = this.repeats.get(id)
		if (this.repeats.delete(id)) return unsent('skipped', 'stale_context', refused)
		if (behind && !this.proposal?.settle && this.passesCard(parsed, id))
			return unsent('skipped', 'stale_context', ASKING)
		// Nothing is sent while the person uses the computer. What comes meanwhile waits until they let go;
		// it was planned on a picture from before that, so the model then looks again.
		if (this.personUsing && takesPart) {
			const released = await this.personReleased(AbortSignal.any([signal, stop]))
			// An answer before a typing command has ended would name one the service has not sent yet.
			await typing?.ended(AbortSignal.any([signal, stop]))
			if (interrupted() || signal.aborted) return stopped()
			packet.run.outdated = true
			return released ? unsent('skipped', 'stale_context') : unsent('interrupted', 'user_input')
		}
		// Nothing is sent while the speaker writes to Namzu, so that they can correct what is to happen.
		// It is said as that, not as a screen that changed.
		if (takesPart && this.host.typing?.()) {
			await typing?.ended(AbortSignal.any([signal, stop]))
			if (interrupted() || signal.aborted) return stopped()
			packet.run.outdated = true
			const refusal = nativeRefusal('typing')
			return unsent(refusal.status, refusal.code, refusal.output)
		}
		// Nothing planned before what was planned was last ended is sent, and nothing that arrived while
		// there was no picture to plan it on. A move only places the session's pointer, but on a place that
		// may be gone.
		if ((takesPart && blind) || this.events?.plannedBeforeEnd(id)) {
			packet.run.outdated = true
			return unsent('skipped', 'stale_context')
		}
		// Keys planned for what a task was to focus are not for what has the keyboard without it.
		if (KEYS.has(parsed.type) && parsed.type !== 'type' && this.events?.plannedBeforeMiss(id)) {
			packet.run.outdated = true
			this.missSkipped = true
			return unsent('skipped', 'stale_context')
		}
		// Planned before a system shortcut that left something else to act on: the model looks again first.
		const outdated = this.events?.plannedBeforeShortcut(id) === true
		if (
			outdated &&
			(parsed.type === 'press' ||
				parsed.type === 'hold' ||
				parsed.type === 'scroll' ||
				parsed.type === 'click' ||
				parsed.type === 'drag')
		) {
			packet.run.outdated = true
			this.floorSkipped = true
			return unsent('skipped', 'stale_context')
		}
		const waiting = AbortSignal.any([signal, stop])
		// While a button is down only its moves, pauses, keys, the wheel and letting go go with it.
		if (this.button && POINTER_OR_TEXT.has(parsed.type)) {
			await typing?.ended(waiting)
			return unsent('failed', 'invalid_command')
		}
		this.running =
			parsed.type === 'type'
				? 'type'
				: parsed.type === 'sleep' || parsed.type === 'wait'
					? 'pause'
					: undefined
		switch (parsed.type) {
			case 'hold': {
				const key = 'key' in parsed ? parsed.key : modifierKey(parsed.modifier, parsed.label)
				// Where nothing is sent for it, only a modifier can be applied to later input.
				if (!this.host.direct || !this.host.liveInput) {
					if (!('modifier' in parsed)) return answer('failed', 'invalid_command')
					this.keyboard.hold(parsed.label, parsed.modifier, key)
					return answer('succeeded')
				}
				if (this.keyboard.holding(key)) return answer('succeeded')
				break
			}
			case 'hangup': {
				// Every command before it has been answered, in order. Answer this one, then end the
				// session as the stop button does, once the answer is on its way.
				const done = answer('succeeded')
				this.host.turnIssue?.('voiceHangup')
				setImmediate(() => this.fail('ended'))
				return done
			}
			case 'angle':
				// Only the drawn pointer turns, so there is nothing to send.
				if (this.host.direct) this.host.turnPointer?.(parsed.degrees)
				return answer('succeeded')
			case 'move':
				if (!pointer) {
					this.host.turnIssue?.('voiceNativeCausePointer')
					return answer('failed', 'execution_failed')
				}
				// A held button is dragged there. Otherwise only the session's own pointer moves, and the
				// app under it is told of it so that it can show what it shows on hover.
				if (this.button) break
				if (this.host.direct) {
					// The picture it was placed on is of a display that is no longer the shared one.
					if (this.host.targetIssue?.()) {
						packet.run.outdated = true
						return answer('skipped', 'stale_context')
					}
					this.host.hover?.(pointer)
					if (!passing) await this.hoverAt(pointer, stop, signal, packet.scene)
				}
				return answer('succeeded')
			case 'sleep': {
				// Time that has passed since the model's last input went out is part of the sleep.
				const covered =
					this.inputAt === undefined
						? 0
						: Math.min(parsed.ms, Math.floor(performance.now() - this.inputAt))
				await pause(parsed.ms - covered, waiting)
				if (interrupted()) return stopped()
				// What the sleep used, waited or covered, is not there for another one.
				if (this.inputAt !== undefined) this.inputAt += parsed.ms
				return answer(
					'succeeded',
					undefined,
					covered
						? `${covered} ms of the ${parsed.ms} ms had already passed since the last input.`
						: undefined,
				)
			}
			case 'wait': {
				const ms = (parsed.timestamp - monotonicSeconds()) * 1000
				if (ms > MAX_NATIVE_WAIT_MS) return answer('failed', 'invalid_command')
				if (ms > 0) await pause(ms, waiting)
				return interrupted() ? stopped() : answer('succeeded')
			}
			case 'hotkey':
				// A held key would make another shortcut of it.
				if (!this.keyboard.empty) return unsent('failed', 'invalid_command')
				break
			case 'press':
				if (this.keyboard.holding(parsed.key)) return unsent('failed', 'invalid_command')
				break
			case 'type':
				return this.typeText(
					id,
					typing ?? LiveTyping.whole(parsed.text),
					outdated,
					epoch,
					stop,
					signal,
					packet.scene,
				)
			case 'scroll':
			case 'click':
				if (!pointer) {
					// No move before it could be placed on a current picture.
					this.host.turnIssue?.('voiceNativeCausePointer')
					return unsent('failed', 'execution_failed')
				}
				break
			case 'drag':
				if (!pointer || !this.host.liveInput || !this.host.direct)
					return unsent('failed', 'execution_failed')
				break
		}
		// A click on a panel's close button or handle stays with the panel: nothing of it reaches what
		// lies under the drawings.
		if ((parsed.type === 'click' || parsed.type === 'drag') && pointer && this.host.direct) {
			const control = this.host.panelPress?.(
				pointer,
				parsed.type === 'click' && parsed.button === 'left' && this.keyboard.empty,
			)
			if (control === 'closed') return answer('succeeded', undefined, 'Closed that panel.')
			if (control === 'erased') return answer('succeeded', undefined, 'Erased that drawing.')
			if (control)
				return unsent(
					'failed',
					'execution_failed',
					control === 'changed'
						? 'A panel or drawing changed there. Look at a new picture before you click.'
						: 'Only a plain left click closes a panel or erases a drawing, and nothing passes through that button.',
				)
		}
		let sending = parsed
		let sentIn = epoch
		let sentStop = stop
		let verify: (() => Promise<NativeAnswer | undefined>) | undefined
		if (asks(parsed) && this.host.direct) {
			// Over a running task it could not be answered: the task has the bar.
			if (this.host.working?.()) await Promise.race([this.host.idle?.(), pause(3000, signal)])
			if (interrupted() || signal.aborted) return stopped()
			if (this.host.working?.()) {
				const busy = nativeRefusal('busy')
				return unsent(busy.status, busy.code, busy.output)
			}
			const asked = await this.askNative(parsed, pointer, signal)
			if (this.closed) return false
			if (asked.verdict === 'no') return unsent('failed', 'execution_failed', DECLINED)
			if (asked.verdict === 'stopped') return unsent(BY_PERSON.status, BY_PERSON.code)
			const withdrawn = () => {
				packet.run.outdated = true
				return unsent('skipped', 'stale_context', WITHDRAWN)
			}
			if (asked.verdict === 'gone') return withdrawn()
			// The click that answered ends what was planned, as any input of the person's does. The answer
			// is their word for this one press: it goes on from here, with the keys they read.
			await this.handSettled(signal)
			if (parsed.type === 'hold') this.allowedByHand = epoch
			// Any other input of theirs since the question may have changed what it showed.
			if (this.personActs - asked.acts > 1) return withdrawn()
			sentIn = this.nativeEpoch
			sentStop = this.nativeEpochStop.signal
			const answeredIn = sentStop
			// Looked at once more right before it goes out, after whatever it still waits for.
			verify = async () => {
				const same = await this.stillThere(asked, pointer)
				// A stop, the command taken back, their own input or a safety check since the answer ends
				// this press as it ends any other.
				if (this.personStops !== asked.stops) return BY_PERSON
				if (this.drops !== asked.drops || answeredIn.aborted || this.events?.checking)
					return { status: 'skipped', code: 'stale_context', output: WITHDRAWN }
				if (!same) return { status: 'skipped', code: 'stale_context', output: MOVED }
			}
			sending = { ...parsed, modifiers: asked.held }
		}
		const reply = await this.sendNative(
			id,
			sending,
			pointer,
			sentIn,
			sentStop,
			signal,
			packet.scene,
			verify,
		)
		if (!reply) {
			// The input may have gone out: never said to be unrun, and nothing more of this reply runs
			// on top of it.
			if (endedByPerson(sentStop)) answer(BY_PERSON.status, BY_PERSON.code)
			else answer('failed', 'execution_failed', MAY_HAVE_GONE_OUT)
			// A key can be the shortcut that opens the system search, or closes it.
			if (parsed.type === 'press') this.events?.shortcutChanged()
			return false
		}
		if ('code' in reply) {
			// What was not current any more is looked at again, as after the person's input.
			if (reply.status === 'skipped') packet.run.outdated = true
			return answer(reply.status, reply.code, reply.output)
		}
		if (parsed.type === 'hold' || parsed.type === 'drag') {
			// Let go of while it was on its way down. It went out, so it is not said to be unrun: a button
			// that came up where it went down was a click, which is not made again unasked.
			if (sentIn !== this.nativeEpoch || sentStop.aborted)
				return endedByPerson(sentStop)
					? answer(BY_PERSON.status, BY_PERSON.code)
					: answer('failed', 'execution_failed', MAY_HAVE_GONE_OUT)
			if (parsed.type === 'drag') {
				this.button = { drag: during ?? 0 }
				this.liftedDrag = undefined
			} else if ('key' in parsed) this.keyboard.hold(parsed.label, undefined, parsed.key)
			else {
				const key = modifierKey(parsed.modifier, parsed.label)
				this.keyboard.hold(parsed.label, parsed.modifier, key)
			}
		}
		return answer('succeeded')
	}

	/** Tells the app under the session's pointer that a pointer is there. The move is done either way. */
	private async hoverAt(
		pointer: DisplayPoint,
		stop: AbortSignal,
		signal: AbortSignal,
		scene: number,
	): Promise<void> {
		const input = this.host.liveInput
		if (!input || this.host.working?.()) return
		const expiresAt = Date.now() + 4000
		const placed = scene === this.sceneRevision ? this.host.locate?.(pointer, expiresAt) : undefined
		if (!placed?.current()) return
		await this.releasing
		if (this.unreleased !== undefined && (await this.sendRelease(this.unreleased)) === 'unknown')
			return
		// What was waited for can have moved the point, ended the reply or let a modifier go.
		if (stop.aborted || signal.aborted || !placed.current()) return
		const modifiers = this.keyboard.modifiers()
		const holding = this.holdLease
		await input(
			{
				kind: 'move',
				x: placed.x,
				y: placed.y,
				modifiers,
				expiresAt,
				// The helper sends the modifiers only while what holds them still stands.
				...(modifiers.length && holding !== undefined ? { holding } : {}),
			},
			AbortSignal.any([signal, stop]),
		).catch(() => undefined)
	}

	/** Waits for typing that has named no picture to end, as long as its picture can still tell that it
	 * is old: it may name it only there. */
	private async pictureNamed(id: string, typing: LiveTyping, signal: AbortSignal): Promise<void> {
		const ms = this.events?.pictureWait(id) ?? 0
		if (!ms) return
		const enough = new AbortController()
		const timer = setTimeout(() => enough.abort(), ms)
		await typing.ended(AbortSignal.any([this.nativeStop.signal, signal, enough.signal]))
		clearTimeout(timer)
	}

	/** Types where the keyboard is: no field is looked for or checked, and
	 * the words go out while the model still writes them. After a click they go to the window it went to. */
	private async typeText(
		id: string,
		typing: LiveTyping,
		/** Planned before a system shortcut that left something else to type into. */
		outdated: boolean,
		epoch: number,
		stop: AbortSignal,
		signal: AbortSignal,
		scene: number,
	): Promise<boolean> {
		const waiting = AbortSignal.any([signal, stop])
		// An answer before the command has ended would name a command the service has not sent yet.
		const answer = async (
			status: ScreenClickResult['status'],
			code?: ScreenClickResult['code'],
			output?: string,
		) => {
			// Nothing more of these words goes out.
			if (this.typingOut === id) this.textEnded()
			await typing.ended(waiting)
			const keep = this.sparesHold(id, epoch, 'computer.type')
			return this.answerNative(id, status, code, output, keep)
		}
		const note = (word: 'Unsent' | 'Refused' | 'Uncertain' | 'Typed') =>
			this.host.turnIssue?.(word === 'Typed' ? 'voiceTextTyped' : `voiceNativeText${word}`)
		const input = this.host.liveInput
		const outdatedNow = () =>
			this.events?.plannedBeforeShortcut(id) === true || this.events?.plannedBeforeEnd(id) === true
		/** Planned for what a task that did not run was to focus. */
		const missed = () => this.events?.plannedBeforeMiss(id) === true
		if (outdated || (epoch === this.nativeEpoch && !waiting.aborted && outdatedNow())) {
			this.waitedOut = true
			this.floorSkipped = this.events?.plannedBeforeEnd(id) !== true
			note('Unsent')
			return answer('skipped', 'stale_context')
		}
		const dated = this.events?.plannedAt(id) ?? 0
		// Held keys would make shortcuts of the words.
		if (!this.keyboard.empty || !input || !this.host.direct) {
			note('Unsent')
			return answer('failed', this.keyboard.empty ? 'execution_failed' : 'invalid_command')
		}
		await new Promise<void>((resolve) => setImmediate(resolve))
		if (this.host.working?.()) await Promise.race([this.host.idle?.(), pause(3000, waiting)])
		// A field takes the keyboard a moment after a click, as after a person's click.
		const settle = this.clickedAt + CLICK_FOCUS_MS - performance.now()
		if (settle > 0) await pause(settle, waiting)
		await this.releasing
		if (this.unreleased !== undefined && (await this.sendRelease(this.unreleased)) === 'unknown') {
			note('Unsent')
			return answer('failed', 'execution_failed')
		}
		let sent = 0
		// How much of a text that stopped partway is there, for what the model is told. `atLeast`: the
		// piece it stopped in went out without saying how far, so more than that may be there.
		const partial = (units: number, atLeast = false) =>
			units
				? atLeast
					? `At least ${units} characters of the text went out, and more may have. Look at the field, and do not send all of it again.`
					: `${units} characters of the text went out. Look at the field, and do not send all of it again.`
				: undefined
		// Words of which some went out, or may have: never said to be unrun, and interrupted only where
		// the person stopped them.
		const cut = (units: number, byPerson: boolean, told?: string, atLeast = false) => {
			const [status, code] = byPerson
				? (['interrupted', 'user_input'] as const)
				: (['failed', 'execution_failed'] as const)
			const said = [partial(units, atLeast) ?? (byPerson ? undefined : MAY_HAVE_GONE_OUT), told]
			return answer(status, code, said.filter(Boolean).join(' ') || undefined)
		}
		const personStopped = () => endedByPerson(stop)
		for (;;) {
			// Nothing goes out while a safety check is open: held words go on once it allows them.
			if (this.events?.checking) await this.checkOver(waiting)
			if (this.closed) return false
			const stopped = epoch !== this.nativeEpoch || waiting.aborted
			let piece = stopped ? DROPPED : await typing.next(sent, waiting)
			// The wait for a task can have outlasted what these words were planned before.
			if (!sent && piece !== DROPPED) {
				await this.pictureNamed(id, typing, waiting)
				piece = await typing.next(sent, waiting)
			}
			if (piece === DONE) {
				note('Typed')
				return answer('succeeded')
			}
			if (this.closed) return false
			// A check can have opened while the words arrived.
			if (piece !== DROPPED && this.events?.checking) continue
			// A task that starts while words go out waits for them: it does not cut them.
			if (piece === DROPPED || (!sent && this.host.working?.())) {
				note(sent ? 'Uncertain' : 'Unsent')
				// Part of the words may be there.
				if (sent) return cut(sent, personStopped(), typing.told)
				if (piece !== DROPPED) {
					const refusal = nativeRefusal('busy')
					return answer(refusal.status, refusal.code, refusal.output)
				}
				// It ended as something that cannot be typed.
				if (!stopped && !waiting.aborted) return answer('failed', 'invalid_command', typing.told)
				const [status, code] = nativeStopped(stop)
				return answer(status, code)
			}
			// A task that ran meanwhile changed the screen, or a later update shows that the words are older
			// than they seemed. Words already going out go on after a task that did not run, unless their
			// own picture says they were for it.
			const redated = (this.events?.plannedAt(id) ?? dated) < dated
			const taskMissed = (!sent || redated) && missed()
			const older = redated && this.spared !== id && outdatedNow()
			if (scene !== this.sceneRevision || taskMissed || older) {
				note(sent ? 'Uncertain' : 'Unsent')
				if (sent) return cut(sent, personStopped())
				this.waitedOut = true
				this.missSkipped = taskMissed
				return answer('skipped', 'stale_context')
			}
			const key = typedKey(piece)
			const expiresAt = Date.now() + 4000
			// A panel such as the system search closes at any click. The rest of its words are not for the
			// window that has the keyboard then.
			const rest = sent ? ({ continues: true } as const) : {}
			const meant = this.meantForSearch(id)
			let reply: LiveInputReply
			const sentAt = performance.now()
			this.typingOut = id
			const back = new AbortController()
			this.pieceOut = back
			try {
				// An interruption or Escape keeps a piece that still waits from going out.
				reply = await input(
					key
						? { kind: 'key', key, modifiers: [], expiresAt, ...rest, ...meant }
						: { kind: 'text', text: piece, modifiers: [], expiresAt, ...rest, ...meant },
					AbortSignal.any([waiting, back.signal]),
				)
			} catch (error) {
				reply =
					error instanceof LiveInputNotSent
						? { status: 'refused', cause: error.reason }
						: { status: 'uncertain' }
			}
			this.pieceOut = undefined
			if (this.closed) return false
			this.noteSearch(reply, meant, key)
			// A check that opened meanwhile took the piece back. What of it did not go out, by the helper's
			// own count, waits with the rest.
			// Any other refusal or cut stands: what stopped that one may not be the check.
			if (
				back.signal.aborted &&
				!waiting.aborted &&
				!personStopped() &&
				reply.status !== 'sent' &&
				(reply.status === 'refused' || reply.typed !== undefined) &&
				TAKEN_BACK.has(reply.cause ?? '')
			) {
				const went = reply.status === 'uncertain' ? (reply.typed ?? 0) : 0
				if (went) {
					if (!sent) this.replied(this.events?.plannedAt(id))
					sent += went
					this.inputWent(sentAt)
				}
				continue
			}
			if (reply.status === 'sent') {
				// Long words are the reply from their first piece: a noise meanwhile does not ask again.
				if (!sent) this.replied(this.events?.plannedAt(id))
				sent += piece.length
				this.inputWent(sentAt)
				continue
			}
			if (reply.status === 'uncertain' || sent) {
				// Some of it is there. The next picture shows what, so nothing invites it a second time.
				note('Uncertain')
				this.noteStop(reply.cause)
				if (reply.status === 'refused') this.noteCheck(reply.check)
				const went = sent + (reply.status === 'uncertain' ? (reply.typed ?? 0) : 0)
				const uncounted = reply.status === 'uncertain' && reply.typed === undefined
				const byPerson = personStopped() || PERSON_CAUSES.has(reply.cause ?? '')
				await cut(went, byPerson, undefined, uncounted)
				return false
			}
			note('Refused')
			if (waiting.aborted) {
				const [status, code] = nativeStopped(stop)
				return answer(status, code)
			}
			this.noteRefusal(reply)
			const refusal = await this.refused(reply.cause, stop, signal)
			return answer(refusal.status, refusal.code, refusal.output)
		}
	}

	/** The mark of a key or text that is meant for the system search. A command planned on a picture taken
	 * after the search was seen to be gone is meant for what that picture shows. */
	private meantForSearch(id: string): { readonly search?: true } {
		const lost = this.search?.lostAt
		// The command's own picture time says that. One that says none is of when it came only after a
		// stop or the person: one of before would not have got this far.
		const taken =
			this.events?.capturedAt(id) ?? (this.search?.stopped ? this.events?.plannedAt(id) : undefined)
		if (lost !== undefined && (taken ?? 0) > lost) this.search = undefined
		return this.search ? { search: true } : {}
	}

	/** What a key or text that came back says about the system search. */
	private noteSearch(reply: LiveInputReply, meant: { readonly search?: true }, key?: string) {
		if (reply.status === 'refused') {
			if (meant.search && this.search && /(^|_)owner$/u.test(reply.cause))
				this.search.lostAt ??= Date.now()
			return
		}
		if (reply.status !== 'sent') return
		if (reply.search) this.search = {}
		else if (reply.desktop) this.search = undefined
		else if (key && SEARCH_LEAVING_KEYS.has(key) && meant.search) {
			// The search goes away, or what it opens comes up: a new picture shows which.
			this.search = undefined
			this.events?.shortcutChanged()
		}
	}

	private noteNative(
		type: 'press' | 'hotkey' | 'scroll' | 'click' | 'drag',
		outcome: 'Unsent' | 'Refused' | 'Sent' | 'Uncertain',
	) {
		const kind =
			type === 'press'
				? 'Key'
				: type === 'hotkey'
					? 'Hotkey'
					: type === 'scroll'
						? 'Scroll'
						: type === 'click'
							? 'Click'
							: 'Drag'
		this.host.turnIssue?.(`voiceNative${kind}${outcome}`)
	}

	/** How an input the engine sent nothing of is answered. One kept back for the person's own key or button
	 * is answered once they let go, as planned on a picture that is no longer current. */
	private async refused(
		cause: string,
		stop: AbortSignal,
		signal: AbortSignal,
	): Promise<Exclude<NativeAnswer, { status: 'succeeded' }>> {
		const refusal = nativeRefusal(cause)
		if (refusal.code !== 'user_input') return refusal
		const released = await this.personReleased(AbortSignal.any([signal, stop]))
		if (stop.aborted) {
			const [status, code] = nativeStopped(stop)
			return { status, code }
		}
		if (!released) return refusal
		this.waitedOut = true
		return { status: 'skipped', code: 'stale_context' }
	}

	/** Undefined when nothing can be said: the input may have gone out, or the session ended. */
	private async sendNative(
		id: string,
		command: Extract<
			NativeCommand,
			{ type: 'press' | 'hotkey' | 'scroll' | 'click' | 'hold' | 'drag' | 'move' }
		>,
		pointer: DisplayPoint | undefined,
		epoch: number,
		stop: AbortSignal,
		signal: AbortSignal,
		scene: number,
		/** For a press the person was asked about: says why it does not go out after all. */
		verify?: () => Promise<NativeAnswer | undefined>,
	): Promise<NativeAnswer | undefined> {
		const unavailable = { status: 'failed', code: 'execution_failed' } as const
		// A held key is noted as a key, a held button and its moves as a drag.
		const noted =
			command.type === 'hold' ? 'press' : command.type === 'move' ? 'drag' : command.type
		const input = this.host.liveInput
		if (!input || !this.host.direct) {
			this.noteNative(noted, 'Unsent')
			return unavailable
		}
		// A click or task from the same packet is admitted in this turn of the event loop. Let it start,
		// then wait for it, so that the key goes after it, as the session sent them.
		await new Promise<void>((resolve) => setImmediate(resolve))
		if (this.host.working?.()) await Promise.race([this.host.idle?.(), pause(3000, signal)])
		if (this.closed || signal.aborted) return
		if (epoch !== this.nativeEpoch || this.host.working?.()) this.noteNative(noted, 'Unsent')
		if (epoch !== this.nativeEpoch) {
			const [status, code] = nativeStopped(stop)
			return { status, code }
		}
		if (this.host.working?.()) return nativeRefusal('busy')
		await this.releasing
		if (this.unreleased !== undefined && (await this.sendRelease(this.unreleased)) === 'unknown') {
			this.noteNative(noted, 'Unsent')
			return unavailable
		}
		// What was waited for can have ended the reply this belongs to.
		if (epoch !== this.nativeEpoch) {
			const [status, code] = nativeStopped(stop)
			return { status, code }
		}
		// A task that ran meanwhile changed what this was planned on: a key would reach another window,
		// and a point other content.
		const missed = KEYS.has(command.type) && this.events?.plannedBeforeMiss(id) === true
		if (scene !== this.sceneRevision || missed) {
			this.missSkipped = missed
			this.noteNative(noted, 'Unsent')
			return { status: 'skipped', code: 'stale_context' }
		}
		if (verify) {
			const no = await verify()
			if (no) {
				this.noteNative(noted, 'Unsent')
				return no
			}
			if (epoch !== this.nativeEpoch) {
				const [status, code] = nativeStopped(stop)
				return { status, code }
			}
		}
		// Room for the engine to build the conversation the first time; the helper's own deadline stays short.
		const expiresAt = Date.now() + 4000
		let request: LiveInputRequest
		// What is held goes with this input, so the helper refuses it once that was let go.
		const holding = this.holdLease
		const relies = holding === undefined ? {} : { holding }
		const lease = holding ?? randomInt(1, 2 ** 47)
		const opens = holding === undefined ? { opens: true as const } : {}
		// An input with nothing held starts over: what was let go before is nothing of its own.
		if (holding === undefined) {
			this.lost = false
			this.liftedDrag = undefined
		}
		if (
			command.type === 'scroll' ||
			command.type === 'click' ||
			command.type === 'drag' ||
			command.type === 'move'
		) {
			const placed = pointer && this.host.locate?.(pointer, expiresAt)
			if (!placed || !placed.current()) {
				this.noteNative(noted, 'Unsent')
				return { status: 'skipped', code: 'stale_context' }
			}
			const at = {
				x: placed.x,
				y: placed.y,
				modifiers: this.keyboard.modifiers(command.type === 'click' ? command.modifiers : []),
				expiresAt,
			}
			request =
				command.type === 'click'
					? {
							kind: 'click',
							...at,
							...(command.button === 'left' ? {} : { button: command.button }),
							...relies,
						}
					: command.type === 'scroll'
						? { kind: 'scroll', ...at, dy: command.dy, dx: command.dx, ...relies }
						: command.type === 'drag'
							? { kind: 'hold', button: command.button, ...at, lease, ...opens }
							: { kind: 'move', ...at, ...(command.ms ? { ms: command.ms } : {}), lease }
		} else if (command.type === 'hotkey') {
			request = { kind: 'hotkey', name: command.name, modifiers: [], expiresAt }
		} else if (command.type === 'hold') {
			request = {
				kind: 'hold',
				key: 'key' in command ? command.key : modifierKey(command.modifier, command.label),
				lease,
				...opens,
				modifiers: this.keyboard.modifiers('modifiers' in command ? command.modifiers : []),
				expiresAt,
			}
		} else {
			request = {
				kind: 'key',
				key: command.key,
				modifiers: this.keyboard.modifiers(command.modifiers),
				expiresAt,
				...this.meantForSearch(id),
				...relies,
			}
		}
		// A click or a system shortcut that went out, or may have, makes every older picture and point stale, as
		// a task's effect does. What the model planned on the picture before a click still runs. So does what it
		// types into the system search, which only opens on top; another desktop shows other windows.
		const changed = () => {
			if (command.type === 'click' || command.type === 'drag' || command.type === 'move')
				this.ownEffect(true)
			else if (command.type === 'hotkey') this.ownEffect(command.name === 'spotlight')
		}
		// A shortcut that did not show its effect is answered as failed where trying again is safe: the search
		// only ever opens, and a desktop that surely did not change was not there to go to. One that may have
		// moved is not sent again unasked, or it could move past the desktop that was meant.
		const unknown = (cause?: string) =>
			command.type === 'hotkey' && (command.name === 'spotlight' || cause === 'unchanged')
				? unavailable
				: undefined
		// Named before it goes down, so that whatever lets go from here on reaches it.
		if (request.kind === 'hold') {
			if (this.lease !== request.lease) {
				this.leaseEpoch = epoch
				this.leaseFloor = this.events?.endedAt ?? 0
				this.leaseNewer = false
			}
			this.lease = request.lease
			this.leaseNewer ||= this.events?.knownAfterEnd(id) === true
		}
		// What was refused never went down: a lease it was the first of holds nothing to let go.
		const unopened = () => {
			if (request.kind === 'hold' && request.opens && this.lease === request.lease)
				this.lease = undefined
		}
		let reply: LiveInputReply
		const sentAt = performance.now()
		try {
			// An interruption or Escape keeps an input that still waits from going out.
			reply = await input(request, AbortSignal.any([signal, stop]))
		} catch (error) {
			if (this.closed) return
			// Refused before the engine was asked: nothing went out.
			if (error instanceof LiveInputNotSent) {
				unopened()
				this.noteNative(noted, 'Unsent')
				// A stop while the pointer was on its way is said as a stop, not as a screen that changed.
				if (stop.aborted) {
					const [status, code] = nativeStopped(stop)
					return { status, code }
				}
				return this.refused(error.reason, stop, signal)
			}
			// Anything else may come after the input went out, a lost connection among them: it is not answered.
			this.shortcutSent = id
			this.noteNative(noted, 'Uncertain')
			// Where nothing of ours stopped it, no word says why.
			if (!stop.aborted) this.noteStop(undefined)
			changed()
			return unknown()
		}
		// It was let go of before it arrived, so it is asked for once more.
		if (request.kind === 'hold' && reply.status !== 'refused' && this.lease !== request.lease)
			void this.sendRelease(request.lease)
		if (reply.status === 'refused') unopened()
		// An engine from before this says only that a shortcut went out, not what it did: not known.
		const silent =
			command.type === 'hotkey' &&
			reply.status === 'sent' &&
			!(command.name === 'spotlight' ? reply.search : reply.desktop)
		if (silent) {
			// What was typed for the search this may have opened goes to no other window.
			if (command.name === 'spotlight') this.search = { lostAt: Date.now() }
			reply = { status: 'uncertain' }
		}
		if (reply.status !== 'refused') this.shortcutSent = id
		this.noteNative(
			noted,
			reply.status === 'sent' ? 'Sent' : reply.status === 'uncertain' ? 'Uncertain' : 'Refused',
		)
		// Only a shortcut to another desktop says that nothing changed.
		if (reply.status === 'uncertain' && reply.cause === 'unchanged') this.shortcutStayed = id
		else if (reply.status !== 'refused') {
			if (command.type === 'click') this.clickedAt = performance.now()
			// A move only points, unless it drags: that one is an input a later pause waits for.
			if (command.type !== 'move' || this.button) this.inputWent(sentAt)
			changed()
		}
		if (request.kind === 'key') {
			this.noteSearch(reply, request, request.key)
			// The keys went to another desktop: as after the named shortcut, the rest is looked at again.
			if (reply.status === 'sent' && reply.desktop) {
				this.events?.shortcutChanged()
				this.ownEffect()
			}
		} else if (reply.status === 'sent' && command.type !== 'scroll') {
			// The system search shortcut leaves typing to the search it opened; after a click or another
			// desktop, typing is for what is there now.
			this.search = reply.search ? {} : undefined
		}
		if (reply.status === 'sent') return { status: 'succeeded' }
		// The click path never answers an uncertain press, so that nothing invites a retry.
		// A drag the person or Escape stopped under way is uncertain like any other: not sent again.
		if (reply.status === 'uncertain') {
			if (silent) return
			this.noteStop(reply.cause)
			// A held drag the engine cut: what became of the button is known, and so is why.
			const cut = stop.aborted ? undefined : dragLifted(reply.cause)
			if (cut) return { status: 'failed', code: 'execution_failed', output: cut }
			return unknown(reply.cause) ?? (PERSON_CAUSES.has(reply.cause ?? '') ? BY_PERSON : undefined)
		}
		if (stop.aborted) {
			const [status, code] = nativeStopped(stop)
			return { status, code }
		}
		this.noteRefusal(reply)
		return this.refused(reply.cause, stop, signal)
	}

	/** What stopped an input that went out in part, or may have. Without a word, nothing said why. */
	private noteStop(cause: string | undefined) {
		if (cause === 'unchanged') return
		this.host.turnIssue?.(cause ? nativeRefusalIssue(cause) : 'voiceNativeCauseNoReply')
	}

	/** Why the engine refused an input, and which of its checks did, where it names one. */
	private noteRefusal({ cause, check }: { readonly cause: string; readonly check?: string }) {
		this.host.turnIssue?.(nativeRefusalIssue(cause))
		this.noteCheck(check)
	}

	private noteCheck(check: string | undefined) {
		const word = LIVE_REFUSAL_CHECKS.find((known) => known === check)
		if (word) this.host.turnIssue?.(`voiceNativeCheck.${word}`)
	}

	close() {
		// The session ends: nothing more is answered.
		clearTimeout(this.skipTimer)
		this.skipTimer = undefined
		for (const _ of this.heldSkips.splice(0)) this.heldIssue('skipDropped')
		if (this.draft) this.draft.command = undefined
		if (this.proposal) this.proposal.command = undefined
		this.nativeStop.abort()
		// What was planned ends with the session, whatever is held comes up, and words still arriving
		// leave the screen.
		this.endNativeEpoch()
		// Also a label already waiting to be drawn: nothing answers it from here on.
		for (const id of this.previews) this.dropPreview(id)
		this.pendingEdit = undefined
		this.closed = true
		this.textEnded()
		this.settleConnection(false)
		this.question = undefined
		clearTimeout(this.block?.leaving)
		this.block = undefined
		this.events?.close()
		clearTimeout(this.timer)
		this.last = undefined
		this.reset()
	}
}

/** How a release ended: all up as asked; all up, with something let go before or not where asked; or not
 * known. */
type LetGo = 'done' | 'lost' | 'unknown'

/** A drawing's name the model cannot use, for the preview of one command. */
function previewKey(commandId: string): string {
	return `preview/${commandId}`
}

/** The command whose preview a drawing's name is, where it is one. */
function previewed(key: string): string | undefined {
	return key.startsWith('preview/') ? key.slice('preview/'.length) : undefined
}

/** A key or click the model marked, to be asked about first. */
type AskedCommand = Extract<NativeCommand, { type: 'press' | 'click' | 'hold' }>

function asks(command: NativeCommand): command is AskedCommand {
	return 'confirm' in command && command.confirm === true
}

/** Which key or click a command is, whether marked or not. */
function pressed(command: NativeCommand): string | undefined {
	if (command.type === 'click') return `click ${command.button}`
	if ((command.type !== 'press' && command.type !== 'hold') || !('key' in command)) return
	return `key ${'modifiers' in command ? [...(command.modifiers ?? [])].sort().join('+') : ''} ${command.key}`
}

const counted = (text: string | undefined) => text?.replace(/\p{Nd}+/gu, '0')

/** A countdown and nothing else: every number that is not the same all three times went down, and is
 * still going down by a second or two. An amount that changed once stays refused, and so does a
 * number beside a currency sign or one with decimals or grouped digits, which is an amount. */
function countingDown(asked: LiveTargetAbout, now: LiveTargetAbout, later: LiveTargetAbout) {
	return (['window', 'dialog'] as const).every((part) => {
		const [first, second, third] = [asked, now, later].map((about) =>
			(about[part] ?? '').split(/(\p{Nd}+)/u),
		) as [string[], string[], string[]]
		return first.every((was, index) => {
			const is = second[index]
			const next = third[index]
			if (was === is && is === next) return true
			const step = Number(is) - Number(next)
			return !amount(first, index) && Number(was) > Number(is) && step > 0 && step <= 2
		})
	})
}

/** How much of a picture's life the look before an approved press can take. */
const LOOK_MS = 3000

/** The same named press, also where one of the two leaves out the application. */
function sameNamedPress(asked: string, again: string) {
	const bare = (task: string) => task.replace(/ in "[^"]*"\.$/u, '.')
	return asked === again || bare(asked) === again || asked === bare(again)
}

/** A currency sign or a three-letter code of one, just before or just after a number. */
const CURRENCY_BEFORE = /(?:\p{Sc}|(?<!\p{L})\p{Lu}{3})\s*$/u
const CURRENCY_AFTER = /^\s*(?:\p{Sc}|\p{Lu}{3}(?!\p{L}))/u

/** Whether the number at `index`, of a text split at its numbers, reads as part of an amount. */
function amount(parts: readonly string[], index: number) {
	const before = parts[index - 1] ?? ''
	const after = parts[index + 1] ?? ''
	const joined = /^[.,'’\u00a0\u202f]$/u
	return (
		CURRENCY_BEFORE.test(before) ||
		CURRENCY_AFTER.test(after) ||
		(joined.test(before) && !!parts[index - 2]) ||
		(joined.test(after) && !!parts[index + 2])
	)
}

/** The same target as the card named: the app, the window and its title, the control, the dialog's
 * sentence and its default button. A target that cannot be read any more is not the same. */
function sameTarget(
	asked: LiveTargetAbout,
	now: LiveTargetAbout | undefined,
	read: (text: string | undefined) => string | undefined = (text) => text,
) {
	return (
		!!now &&
		asked.app === now.app &&
		asked.hwnd === now.hwnd &&
		read(asked.window) === read(now.window) &&
		asked.control === now.control &&
		asked.button === now.button &&
		read(asked.dialog) === read(now.dialog)
	)
}

/** The point the card was raised for still lies where it lay, on the same screen. */
function samePlace(
	asked: { readonly x: number; readonly y: number; readonly screenId: string },
	now: { readonly x: number; readonly y: number; readonly screenId: string } | undefined,
) {
	return !!now && asked.x === now.x && asked.y === now.y && asked.screenId === now.screenId
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve()
		const timer = setTimeout(done, ms)
		function done() {
			clearTimeout(timer)
			signal.removeEventListener('abort', done)
			resolve()
		}
		signal.addEventListener('abort', done, { once: true })
	})
}

/** How a native command that an ended epoch kept from running is answered. */
function nativeStopped(
	stop: AbortSignal,
): ['skipped', 'stale_context'] | ['interrupted', 'user_input'] {
	return stop.reason === 'stale' || stop.reason === 'typed'
		? ['skipped', 'stale_context']
		: ['interrupted', 'user_input']
}

/** Why the engine sent nothing, in the service's terms: the person's own input, a picture that is no
 * longer current, or anything else, which did not run. */
/** Why a native input was refused before anything was sent, in fixed words. The cause itself is never logged. */
function nativeRefusalIssue(cause: string): NativeIssue {
	switch (cause.replace(/^visual_/u, '')) {
		case 'accessibility_denied':
			return 'voiceNativePermission'
		case 'secure':
			return 'voiceNativeSecureInput'
		case 'owner':
			return 'voiceNativeCauseOwner'
		case 'app':
			return 'voiceNativeCauseApp'
		case 'app_keys':
			return 'voiceNativeCauseAppKeys'
		case 'surface':
			return 'voiceNativeCauseSurface'
		case 'label':
			return 'voiceNativeCauseLabel'
		case 'input':
		case 'drag_input':
			return 'voiceNativeCauseInput'
		case 'stopped':
		case 'drag_stopped':
			return 'voiceNativeCauseStopped'
		case 'frame':
			return 'voiceNativeCausePicture'
		case 'busy':
		case 'typing':
			return 'voiceNativeCauseBusy'
		case 'terminal':
			return 'voiceNativeCauseTerminal'
		default:
			return 'voiceNativeCauseOther'
	}
}

function nativeRefusal(cause: string): Exclude<NativeAnswer, { status: 'succeeded' }> {
	if (cause === 'input' || cause === 'visual_input')
		return { status: 'interrupted', code: 'user_input' }
	if (cause === 'frame' || cause === 'visual_frame')
		return { status: 'skipped', code: 'stale_context' }
	// The speaker writes to Namzu, or another screen is shared now: what was planned is looked at again.
	if (cause === 'typing' || cause === 'screen')
		return { status: 'skipped', code: 'stale_context', output: refusalSentence(cause) }
	return { status: 'failed', code: 'execution_failed', output: refusalSentence(cause) }
}

/** What the model is told of a refused input: why, and what to do instead. Fixed words only, and a
 * cause is named only where it was established where the input was refused. */
function refusalSentence(cause: string): string {
	switch (cause.replace(/^visual_/u, '')) {
		case 'label':
			return 'This is a dialog, or a default or window button, so it is pressed by name: use select with its exact visible name.'
		case 'typing':
			return 'The speaker is typing in the bar. Wait for them, then look again.'
		case 'screen':
			return 'The shared screen changed. Look at a new picture.'
		case 'grant':
			return 'Full access ended. Tell the speaker to open Computer Use again.'
		case 'busy':
			return 'A task or a drag is using the screen. Wait for it to end, then look again.'
		case 'owner':
			return 'The window meant for this could not take the input. Look at a new picture.'
		case 'path':
			return 'Another window covers part of that path, or it leaves its window. Look at a new picture.'
		case 'app':
			return 'Computer use is not allowed in this app. Tell the speaker, and do not try another way.'
		case 'app_keys':
			return 'This app takes no keys or text from voice. Tell the speaker, and do not try another way to type there.'
		case 'text':
			return 'Those words hold a line break or a control character. Press return as a key instead.'
		case 'locked':
			return 'The Mac is locked.'
		case 'setting':
			return 'The speaker has set Namzu never to use their keyboard or mouse. Tell them, and do not try another way.'
		case 'drag_system':
		case 'drag_cut':
			return DRAG_LIFTED[cause.endsWith('system') ? 'drag_system' : 'drag_cut']
		case 'held':
			return 'Not while a key or button is held. Release it first.'
		case 'released':
			return 'What was held has already been let go.'
		case 'secure':
			return 'A password or other secure field has the keyboard, so no keys or text can go there.'
		case 'terminal':
			return 'A terminal inside the editor has the keyboard, so no keys or text go there.'
		case 'surface':
			return 'That surface is protected or cannot take this input.'
		case 'accessibility_denied':
			return `${macAccessibilityName(process.getSystemVersion?.() ?? '')} is turned off for Namzu Computer Use on this Mac.`
		default:
			return 'The target could not take the input.'
	}
}
