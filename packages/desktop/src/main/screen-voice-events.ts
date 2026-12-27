import { type Hash, createHash } from 'node:crypto'
import { type ScreenInspection, refusalReset } from '../shared/control-bar-voice.js'
import { sentScreenCapture } from '../shared/screen-capture-time.js'
import {
	DRAWING_SCREEN_COMMANDS,
	INERT_SCREEN_COMMANDS,
	NATIVE_SCREEN_COMMANDS,
	type SCREEN_INPUT_AGES,
	type SCREEN_INPUT_KINDS,
	SCREEN_INSPECT_COMMAND,
	SCREEN_LIFECYCLE_EVENTS,
	SCREEN_TEXT_COMMAND,
	TASK_SCREEN_COMMANDS,
	droppableScreenCommand,
	screenErrorInput,
	serverCodeWord,
} from '../shared/screen-command-types.js'
import { type LiveDrawing, previewLiveLabel } from './live-drawing.js'
import { MAX_INK_POINTS, MAX_INK_TEXT } from './live-ink.js'
import { type LivePictureSize, liveDragPoint, livePointerPair } from './live-pointer-pair.js'
import {
	type DisplayPoint,
	recentScreenCapture,
	screenCaptureTime,
	selectionCapture,
} from './live-screen-point.js'
import { isNamedNavigation } from './live-screen-session.js'
import {
	LiveTyping,
	type TextForm,
	plainWords,
	streamedTyping,
	textForm,
	typedText,
} from './live-typing.js'
import { MISAIMED, UNASKABLE, aimsInput } from './screen-native-commands.js'
import {
	type LiveIntent,
	nativeInText,
	parseLiveIntent,
	parseVoiceIntent,
	rejectedLiveIntent,
} from './voice-intent.js'

const MAX_EVENT_LENGTH = 65_536
const MAX_UPDATES = 64
const MAX_TEXT_LENGTH = 4096
/** How many expired partial commands keep what matches their late end. */
const MAX_EXPIRED_PARTIALS = 64
/** The most UTF-8 bytes of words one typing command carries, the limit for streamed typing. */
const MAX_TYPED_BYTES = 8187
/** The longest a text command's body is kept: those words with every unit escaped, in their wrapper. */
const MAX_BODY_LENGTH = MAX_TYPED_BYTES * 6 + 64
const PARTIAL_TIMEOUT_MS = 15_000
/** How long, at most, a command that says no picture time is doubted after what was planned was ended,
 * after a system shortcut or after a task did not run. */
const DOUBT_MS = 2000
/** How long a move and click wait for a name to begin before they run as a click of their own. */
const COMMAND_TYPE = SCREEN_TEXT_COMMAND
const INSPECT_TYPE = SCREEN_INSPECT_COMMAND
/** The native commands a held drag goes on through. */
const HELD_THROUGH: ReadonlySet<unknown> = new Set([
	'computer.move',
	'computer.release',
	'computer.sleep',
	'computer.wait',
])
const inertTypes = INERT_SCREEN_COMMANDS
// An unfamiliar standalone ready body is opaque, never an intent.
const canDropUnknownReady = droppableScreenCommand

export type ScreenVoiceFailure =
	| 'handshake'
	| 'transport'
	| 'protocol'
	| 'safety'
	| 'interrupted'
	| 'limit'
	/** The service ended the session in the ordinary way: it expired, or the server closed it. */
	| 'ended'
	/** The service reported an error it cannot go on from, or one about an input of ours it had not
	 * yet accepted. The connection itself was fine. */
	| 'service'

/** Closed diagnostic codes only. Never send event fields or payloads to diagnostics. */
export type ScreenProtocolIssue =
	| 'screenEnvelope'
	| 'screenSequence'
	| 'screenReplay'
	| 'screenCommandType'
	| `screenTextForm.${TextForm}`
	| 'screenCommandId'
	| 'screenPointerClick'
	| 'screenPointerName'
	| 'screenLabelOverlap'
	| 'screenBeginOverlap'
	| 'screenMissingBegin'
	| 'screenDroppedPointer'
	| 'screenDroppedLabel'
	| 'screenDroppedReady'
	| 'screenNativeInText'
	| 'screenDroppedUnknownReady'
	| 'screenDroppedInspect'
	| 'screenDroppedInterrupted'
	| 'screenFrameMissing'
	| 'screenFrameMismatch'
	| 'screenFrameRetired'
	| 'screenFrameStale'
	/** A local check refused the picture: no local turn, no measured size, a picture from before a gap,
	 * or a live picture that is not the one the command began on. */
	| 'screenFrameNoTurn'
	| 'screenFrameNoSize'
	| 'screenFrameAfterGap'
	| 'screenFrameLiveMismatch'
	| 'screenFrameTurn'
	| 'screenOperation'
	| 'screenDelta'
	| 'screenMismatch'
	/** A text command was longer than this host takes. Only that command failed. */
	| 'screenTextTooLong'
	/** What a command refused for its picture asked for. */
	| `intent${'Draft' | 'Task' | 'Point' | 'Mark' | 'Route'}`
	/** An event type this host does not act on, as a plain code word; once for each in a session. */
	| `eventType.${string}`
	/** What the service sent that can end a session, before anything is decided about it. */
	| 'screenEndError'
	| 'screenEndClosed'
	| 'screenEndService'
	| 'screenEventLifecycle'
	| `closeReason.${CloseReason}`
	/** The service's error code and type, each only as a plain code word, `other` otherwise. */
	| `errorCode.${string}`
	| `errorType.${string}`
	| 'errorHasClientEventId'
	| `errorFor.${(typeof SCREEN_INPUT_KINDS)[number] | 'none'}`
	| 'errorPending'
	| 'errorAccepted'
	| `errorAge.${(typeof SCREEN_INPUT_AGES)[number]}`

type CloseReason =
	| 'clientClosed'
	| 'expired'
	| 'protocolError'
	| 'serverClosed'
	| 'missing'
	| 'other'

function closeReason(reason: unknown): CloseReason {
	if (reason === undefined || reason === null) return 'missing'
	if (reason === 'client_closed') return 'clientClosed'
	if (reason === 'expired') return 'expired'
	if (reason === 'protocol_error') return 'protocolError'
	if (reason === 'server_closed') return 'serverClosed'
	return 'other'
}

/** Error codes a session cannot go on from. */
const FATAL_ERRORS: ReadonlySet<string> = new Set([
	'forbidden',
	'state_resync_required',
	'history_unavailable',
	'history_store_unavailable',
	'history_writer_fenced',
	'history_checkpoint_failed',
	'task_state_conflict',
])

/** Errors about the history the service holds for this computer. Where one was offered, another session
 * with a new history goes on with the work. */
const HISTORY_ERRORS: ReadonlySet<string> = new Set([
	'state_resync_required',
	'history_unavailable',
	'history_store_unavailable',
	'history_writer_fenced',
	'history_checkpoint_failed',
	'history_already_started',
])

/** What the service can ask of the history this computer keeps. Neither is answered here: no picture
 * or audio is kept, and no older item is held back from what is offered. */
const MEMORY_REQUESTS: ReadonlySet<string> = new Set([
	'memory.history.request',
	'memory.attachment.request',
])

/** The most event types that are told apart in one session. */
const MOST_NOTED_EVENTS = 16

/** A service that takes no history in its session request says so with one of these. */
const UNSUPPORTED_HISTORY: ReadonlySet<unknown> = new Set([
	'Unsupported field in session.history.',
	'Unsupported field in session.state_snapshot.',
])

/** `lost`: another session with a new history goes on. `unsupported`: one without history does. */
export type HistoryFailure = 'lost' | 'unsupported'

function historyFailure(event: Record<string, unknown>): HistoryFailure | undefined {
	const error = event.error
	if (event.type !== 'error' || !record(error) || typeof error.code !== 'string') return
	if (HISTORY_ERRORS.has(error.code)) return 'lost'
	if (error.code === 'invalid_session' && UNSUPPORTED_HISTORY.has(error.message))
		return 'unsupported'
}

/** The longest a memory update is, as text: the peer takes no more. */
const MAX_MEMORY_EVENT_LENGTH = 1024 * 1024

function memoryUpdate(event: Record<string, unknown> | undefined): boolean {
	return event?.type === 'memory.update'
}

/** An error that another session would only meet again. */
function refusal(event: Record<string, unknown>): boolean {
	const code = record(event.error) ? event.error.code : undefined
	return code === 'rate_limit_exceeded' || code === 'forbidden' || code === 'input_too_large'
}

/** Before the session is verified, or in a one-shot question, anything that may end it still does. */
const endedBeforeReady: ReadonlySet<string> = new Set([
	'error',
	'session.closed',
	...SCREEN_LIFECYCLE_EVENTS,
])

function record(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const prototype: unknown = Object.getPrototypeOf(value)
	return prototype === Object.prototype || prototype === null
}

function decode(raw: unknown): Record<string, unknown> | undefined {
	if (typeof raw !== 'string') return record(raw) ? raw : undefined
	try {
		const parsed: unknown = JSON.parse(raw)
		return record(parsed) ? parsed : undefined
	} catch {
		return
	}
}

// Only these coarse stages may leave the decoder. A command can contain
// arbitrary screen text, even when its shape is invalid.
export type ScreenIntentIssue =
	| 'voiceIntentBatch'
	| 'voiceIntentReply'
	| 'voiceIntentCommand'
	| 'voiceIntentPoint'
	| 'voiceIntentPointTurn'
	| 'voiceIntentLabel'
	| 'voiceIntentFrame'
	/** No local turn of the microphone is bound to the command, while its picture was current. */
	| 'voiceIntentTurn'
	| 'voiceIntentPartial'
	| 'voiceIntentPointerTimeout'
	| ReturnType<typeof rejectedLiveIntent>

/** A complete keyboard, wheel or timing command, in the order the session sent it. */
export interface NativeReady {
	readonly id: string
	readonly command: Record<string, unknown>
	/** Where the last absolute move put the pointer, in the picture it was measured on. For a move of
	 * a drag, where that move puts it. */
	readonly pointer?: DisplayPoint
	/** The drag that was recording when this command came, or that this computer.drag starts. Each
	 * drag has its own number. Without one, nothing of a drag is recording, so a drag the host still
	 * holds ended before this command. */
	readonly drag?: number
	/** The size of the picture a drawing was placed on. Absent when that picture is gone. */
	readonly picture?: LivePictureSize
	/** The words of a typing command that started while they still stream. */
	readonly typing?: LiveTyping
	/** It arrived while there was no picture of the current screen: after a gap, or before a successor's
	 * first one. */
	readonly blind?: true
	/** A text command refused at this place. It has its answer already; nothing planned after it runs. */
	readonly refused?: TextSkip
	/** A text command of the same packet came before it: what that one asks stands by its turn. */
	readonly behind?: true
	/** It was cut off: what cut it has ended what was planned, so its turn ends nothing more. */
	readonly covered?: true
}

/** What native commands that depend on one another share: once one of them did not run, what follows
 * does not either, also in a later message that ends a command begun after it. */
export interface NativeRun {
	broken: boolean
	/** It broke because what was planned is no longer current: the rest is looked at again, not failed. */
	outdated?: boolean
}

/** How a safety check can end without allowing the action. `expired` is a check that never finished. */
export type UnknownCommandName = 'voiceUnknownConfirm' | 'voiceUnknownDraw' | 'voiceUnknownOther'

/** Never the type itself: a name from a closed list, so nothing the service sends is kept. */
/** Drawing commands that are counted apart when they are dropped: windows of its own,
 * which nothing here draws, and ink where this session runs no native command. */
const UNDRAWN_COMMANDS: ReadonlySet<unknown> = new Set([
	'computer.ink',
	'computer.canvas',
	'computer.canvas.list',
])

export function unknownCommandName(type: unknown): UnknownCommandName {
	if (typeof type === 'string' && type.startsWith('computer.confirm')) return 'voiceUnknownConfirm'
	if (UNDRAWN_COMMANDS.has(type)) return 'voiceUnknownDraw'
	return 'voiceUnknownOther'
}

/** What a command that does not run is told. The model's own end of its work, or of the session, is
 * answered as overtaken, never as something that failed. */
function unrun(type: unknown, otherwise: TextSkip): TextSkip {
	return type === 'computer.stop' || type === 'computer.hangup' ? 'stale_context' : otherwise
}

export type SafetyEnd = 'blocked' | 'cancelled' | 'unavailable' | 'expired'
const SAFETY_ENDS: ReadonlySet<unknown> = new Set(['blocked', 'cancelled', 'unavailable'])

function checkName(value: unknown): string | undefined {
	return typeof value === 'string' && value && value.length <= 256 ? value : undefined
}

/** What a blocked check says of itself, as plain untrusted text: at most 4096 characters, one line for
 * each of its lines, without control or formatting characters. Nothing where it says more. */
function checkExplanation(value: unknown): string | undefined {
	if (typeof value !== 'string' || value.length > 8192 || [...value].length > 4096) return
	const lines = value
		.split(/[\n\r\u2028\u2029]+/u)
		.map((line) =>
			line
				.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
				.replace(/\s+/gu, ' ')
				.trim(),
		)
		.filter(Boolean)
	return lines.length ? lines.join('\n') : undefined
}

/** What the model is told of a typing command that is not completed after its words began to go out. */
const DAMAGED =
	'To type, send only the words themselves as the text of computer.text, with nothing around them.'
const TOO_LONG =
	'That is more than one command carries: send the text as several shorter computer.text commands.'

/** Whether a text command's body is more than this host takes: a typing command by the bytes of its
 * words, anything else by its length. `bare`: words may come as they are. */
function overLimit(body: string, bare: boolean): boolean {
	if (body.length > MAX_BODY_LENGTH) return true
	const typed = streamedTyping(body) ?? (bare ? plainWords(body) : undefined) ?? typedText(body)
	return typed === undefined
		? body.length > MAX_TEXT_LENGTH
		: Buffer.byteLength(typed) > MAX_TYPED_BYTES
}

interface ScreenVoiceEventsOptions {
	readonly id: string
	/** Present only where native commands run. Each one that was not refused must get a result. */
	readonly native?: (commands: readonly NativeReady[], run: NativeRun) => void
	/** The command `commandId` names what the click `clickId` waits for: unless that click ran, whatever
	 * answers the command answers it too. */
	readonly paired?: (commandId: string, clickId: string) => void
	/** With Full access, a left click after a move runs where the pointer is,
	 * instead of waiting for a name. */
	readonly clicks?: boolean
	readonly result: (value: LiveIntent, clickId?: string) => void
	/** Names the command whose intent `result` publishes next. */
	readonly publishing?: (commandId: string) => void
	/** Complete commands of the session that were dropped before anything ran, so each can be
	 * answered, with the code that says why (see `TextSkip`). */
	readonly skipped?: (commandIds: readonly string[], answer: TextSkip) => void
	/** The service refused the open typed question, named by its event id, as too large. True when it
	 * was the open question, which then ends on its own. */
	readonly questionTooLarge?: (eventId: string) => boolean
	/** What runs is interrupted. With `takenBack`, the service took those commands back: only what was
	 * planned ends, and a task that runs goes on unless one of them started it. */
	readonly interrupted?: (takenBack?: readonly string[]) => void
	/** Present where a history was offered to the session: `memory.update` events go here, also before
	 * the session is ready, and an error about the history can be gone on from. */
	readonly memory?: (event: Record<string, unknown>) => void
	/** False when the `session.created` did not restore what was offered. */
	readonly created?: (event: Record<string, unknown>) => boolean
	/** A command about a task of the service's own memory: nothing on the screen is done for it, and it
	 * has its own answer. */
	readonly task?: (commandId: string, taskId: unknown, type: string) => void
	readonly questionPending?: () => boolean
	/** `resetsAt`: when a used-up allowance comes back, in ms, where the service said so. */
	readonly failed: (reason: ScreenVoiceFailure, resetsAt?: number) => void
	readonly issue?: (code: ScreenProtocolIssue) => void
	readonly unrecognized?: (cause: ScreenIntentIssue) => void
	/** A command type outside the ones this client knows ended the session; only its name from a
	 * closed list is counted, to learn which other commands the service sends. */
	readonly unknownCommand?: (name: UnknownCommandName) => void
	readonly invalidate?: () => void
	/** A safety check ended without allowing the action: nothing of it ran, and the session goes on.
	 * `explanation` is what a block says of itself, as untrusted plain text. */
	readonly reviewEnded?: (outcome: SafetyEnd, explanation?: string) => void
	/** A safety check began, or the last open one ended: see `checking`. */
	readonly checking?: () => void
	/** Asked as a check begins, before `checking`: true where the words going to the keyboard wait it
	 * out instead of ending with it. `arriving`: a text command is still arriving that they may be. */
	readonly holdTyping?: (arriving: boolean) => boolean
	/** The service cancelled a command this host already took in full. False when it had already been
	 * answered or never ran, so nothing else has to stop. */
	readonly cancelled?: (commandId: string) => boolean
	readonly connected?: () => void
	readonly accepted?: (id: string) => void
	readonly inspect?: (request: ScreenInspection) => void
	/** A label as far as its words have come. Without one, the preview under this id goes away; a
	 * label that then runs takes it over instead. */
	readonly preview?: (
		id: string,
		label?: { readonly drawing: LiveDrawing; readonly picture: LivePictureSize },
	) => void
	/** Ink as far as it has arrived, as one command with every point and word so far. Without one, what
	 * was arriving under this id is not coming; a command that then runs takes it over instead. */
	readonly inkPreview?: (
		id: string,
		ink?: { readonly command: Record<string, unknown>; readonly picture: LivePictureSize },
	) => void
	/** Something other than a move, a pause or the release came while this drag recorded. It is told
	 * between the native commands of its packet: after those that came before it, before those that
	 * came after, whose `run` it gets. Nothing is dropped. */
	readonly dragEnded?: (drag: number, run?: NativeRun) => void
}

interface ActiveCommand {
	readonly turn?: number
	readonly selectionSize?: LivePictureSize
	readonly beganLive: boolean
	readonly captureNtp: unknown
	readonly id: string
	readonly type: string
	readonly beganAfterResult: boolean
	/** What it was begun after: it and what follows its end depend on that. */
	readonly run: NativeRun
	readonly native?: boolean
	/** Its body grew past what this host takes: the rest is not kept, and it is answered as failed. */
	oversized?: boolean
	/** The words of a typing command that are already on their way to the keyboard. */
	typing?: LiveTyping
	/** A safety check began while it arrived: if it is words to type, they wait for the check to allow
	 * them. As anything else it is refused. */
	held?: boolean
	/** How much of its time was left when the check began. */
	left?: number
	/** Where a label goes and how it looks, as its begin said, so that its words show as they come. */
	preview?: {
		readonly at: unknown
		readonly style: unknown
		readonly picture: LivePictureSize
		shown: boolean
	}
	/** Ink whose points and words are drawn as they come, from what its begin said of it. */
	ink?: {
		readonly command: Record<string, unknown>
		/** Every point so far, the ones it began with among them. Only added to, so that a point costs no
		 * copy of those before it: what is handed on is read at once. */
		readonly points: unknown[]
		text: string
		readonly picture: LivePictureSize
		shown: boolean
		/** No more of it is drawn as it comes: the finished command is read on its own. */
		ended?: true
	}
	text: string
	discard: boolean
	/** It was cut off, so another command may begin before it ends. */
	interrupted?: boolean
	/** The person cut it off: it is answered as interrupted by them. Otherwise as stale. */
	byPerson?: boolean
	deadline?: number
	timer?: ReturnType<typeof setTimeout>
}

interface PictureContext {
	readonly size: LivePictureSize
	readonly turn: number
}

// Local geometry is not evidence of quiet. Only a host that can verify a
// field after the local speech boundary may retain an unfinished draft turn.
interface LiveSelectionPicture extends LivePictureSize {
	readonly speaking: number
	readonly waitForDraft?: true
}

export function isSingleNamedSelection(
	value: LiveIntent,
): value is Extract<LiveIntent, { kind: 'task' }> {
	return (
		value.kind === 'task' && !!value.at && !value.following && /^Click "\p{L}/u.test(value.task)
	)
}

/** What a command refused for its picture asked for, as a word. Never its text or position. */
function intentWord(
	value: LiveIntent,
	route = false,
): `intent${'Draft' | 'Task' | 'Point' | 'Mark' | 'Route'}` {
	if (value.kind === 'draft' || value.kind === 'clearDraft') return 'intentDraft'
	if (value.kind === 'point') return 'intentPoint'
	if (value.kind === 'mark') return 'intentMark'
	if (route || (value.kind === 'task' && !value.at && isNamedNavigation(value.task)))
		return 'intentRoute'
	return 'intentTask'
}

interface PointerHint {
	readonly moveId: string
	readonly turn?: number
	clickId?: string
	readonly deadline: number
	/** The picture the move was measured on, whoever was speaking. A native move and click need no more. */
	size: LivePictureSize | undefined
	context: PictureContext | undefined
	rejection?: 'voiceIntentPoint' | 'voiceIntentPointTurn'
	move?: Record<string, unknown>
	pair?: ReturnType<typeof livePointerPair>
	timer: ReturnType<typeof setTimeout>
}

function selectsByName(text: string): boolean {
	try {
		const value: unknown = JSON.parse(text)
		return record(value) && value.kind === 'select'
	} catch {
		return false
	}
}

/** Only the name of one visible control can complete a point. No task supplied by
 * the peer is executable through this route. Reuse the named-control validator. */
function namedPointer(text: string, hint: PointerHint) {
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		return
	}
	if (
		!record(value) ||
		value.kind !== 'target' ||
		Object.keys(value).length !== 2 + Number('confirm' in value) ||
		typeof value.text !== 'string'
	)
		return
	if (!hint.pair) return
	const { x, y } = hint.pair.at
	const intent = parseLiveIntent(
		JSON.stringify({
			kind: 'select',
			text: value.text,
			at: `${x},${y}`,
			...('confirm' in value ? { confirm: value.confirm } : {}),
		}),
	)
	// Keep the label validator, but do not round-trip measured pixels through its 0–999 grid.
	if (intent?.kind === 'task' && intent.at?.x === x && intent.at.y === y)
		return { ...intent, at: hint.pair.at }
}

/**
 * How a command that never ran is answered, in the service's codes. `user_input` (interrupted) when the
 * person or the service stopped it. `stale_context` (skipped) only when
 * its picture was not current, so that the same request from the current picture can run.
 * `invalid_command` (failed) when the command itself could not be read as one this host runs.
 * `execution_failed` (failed) for any other refusal: nothing ran, and the same command would be refused
 * again.
 */
export type TextSkip = 'stale_context' | 'execution_failed' | 'invalid_command' | 'user_input'

/** The answer for a text refused for this cause. Without a cause, nothing but its picture refused it. */
export function textSkip(cause: ScreenIntentIssue | undefined): TextSkip {
	if (cause === undefined || cause === 'voiceIntentFrame') return 'stale_context'
	switch (cause) {
		case 'voiceIntentBatch':
		case 'voiceIntentReply':
		case 'voiceIntentCommand':
		case 'voiceIntentPoint':
		case 'voiceIntentPointTurn':
		case 'voiceIntentLabel':
		case 'voiceIntentTurn':
		case 'voiceIntentPartial':
		case 'voiceIntentPointerTimeout':
			return 'execution_failed'
		// The text itself is not a command this host reads.
		default:
			return 'invalid_command'
	}
}

/** Notes why this packet refused one of its texts, so that it is answered by its own cause. */
function refuseText(batch: CommandBatch, id: string, cause: ScreenIntentIssue) {
	batch.refusals ??= new Map()
	if (!batch.refusals.has(id)) batch.refusals.set(id, textSkip(cause))
	// Only an answer to the person surely was nothing that later input rests on.
	if (cause !== 'voiceIntentAnswer') holdBack(batch, id, textSkip(cause))
}

/** How a command is answered that was cut off before it ended, where it was. */
function cutOff(command: { interrupted?: boolean; byPerson?: boolean }): TextSkip | undefined {
	if (command.byPerson) return 'user_input'
	return command.interrupted ? 'stale_context' : undefined
}

/** A refused text takes its place among the native commands, so that nothing planned after it runs. A
 * release still does. */
function holdBack(batch: CommandBatch, id: string, answer: TextSkip, covered = false) {
	const command = { type: COMMAND_TYPE }
	batch.natives.push({ id, command, refused: answer, ...(covered ? { covered: true } : {}) })
}

/** Whether a text command's body is surely an answer to the person, which no input depends on. */
function isAnswer(body: unknown): boolean {
	const kind = typeof body === 'string' ? parseLiveIntent(body)?.kind : undefined
	return kind === 'reply' || kind === 'clarify'
}

/** Whether a text command's body says to stop. */
function isStop(body: unknown): boolean {
	return typeof body === 'string' && parseLiveIntent(body)?.kind === 'stop'
}

function takeBack(batch: CommandBatch, id: string) {
	batch.takenBack ??= []
	batch.takenBack.push(id)
}

interface CommandBatch {
	inspect?: { id: string; capture: unknown }
	atomicInspect: boolean
	began: boolean
	label: boolean
	completed: number
	inert: boolean
	recovered?: Extract<ScreenProtocolIssue, `screenDropped${string}`>
	unrecognized?: ScreenIntentIssue
	/** The commands of this packet the service took back. */
	takenBack?: string[]
	expired: number
	results: { id: string; value: LiveIntent; clickId?: string }[]
	natives: NativeReady[]
	/** What the native commands of this packet depend on: that of a command begun in an earlier one and
	 * going on here, or one of its own. */
	run: NativeRun
	/** Every complete text command of this packet. None runs unless the packet is published. */
	texts: string[]
	/** How each text this packet refused for a reason of its own is answered. A text with none here was
	 * refused for the packet as a whole, and is answered by the packet's cause. */
	refusals?: Map<string, TextSkip>
	/** A drag this packet ended without its release, and how many of `natives` came before that. */
	dragEnded?: { readonly drag: number; readonly at: number }
}

// Keep enough framing to drain late fragments without retaining any text.
interface ExpiredCommand {
	readonly type: string
	readonly fragments: Hash
	length: number
	/** Whoever answers it is not the parser: its typer. */
	readonly answeredElsewhere?: boolean
	/** It was cut off: its late end is answered as stale, not as one that only ran out of time. */
	interrupted?: boolean
	/** The person cut it off. */
	byPerson?: boolean
}

/** Admit only complete, sequential intent commands from the negotiated screen-and-mic session. */
export class ScreenVoiceEvents {
	private phase: 'opening' | 'ready' | 'closed' = 'opening'
	/** What the service's own words say about a new session after this one: `again` when it only
	 * expired or was closed by the server, `never` when it refused or was ended on purpose. */
	outcome?: 'again' | 'never'
	/** Set when the session ends for its history. */
	history?: HistoryFailure
	/** The event types not acted on that were already noted. */
	private readonly noted = new Set<string>()
	/** The service asked something of the history before the session was ready. */
	private askedMemory = false
	private nextBatch = 1
	/** Every command id of the session, for as long as it lasts: none is ever run twice. `unknown` is a
	 * command this host does not know, still streaming; `inspect` one the renderer answers; `answered`
	 * one that is over, which a later cancellation stops nothing for. */
	private readonly seen = new Map<
		string,
		| 'reserved'
		| 'answered'
		| 'publishedAnswer'
		| 'droppedTask'
		| 'unknown'
		| 'inspect'
		/** A task command that is still coming. */
		| 'task'
		| ExpiredCommand
	>()
	private active?: ActiveCommand
	private pointer?: PointerHint
	private nativePointer?: DisplayPoint
	/** Where the last move that ran put the pointer. */
	private movedTo?: DisplayPoint
	/** Where moves that did not run were to put it. */
	private readonly unmade = new WeakSet<DisplayPoint>()
	/** The picture the last native click was sent from. */
	private clickCapture: unknown
	/** The size of the picture on screen with the packet at hand, as the renderer measured it. */
	private measured?: LivePictureSize
	/** The packet being read now, or the last one that was. */
	private reading?: CommandBatch
	/** The drag recording from its computer.drag to its release, 0 when none is. While one records,
	 * every move is a point of its path, wherever it comes in a packet. */
	private dragging = 0
	/** The last detail asked for while a drag was held, and that drag. */
	private lookedOnDrag?: { readonly id: string; readonly drag: number }
	private drags = 0
	private pictureFloor = 0
	/** As `pictureFloor`, for native commands: a click of the model's own does not raise it. So
	 * the rest of what the model planned on one picture still runs after a click it made there. */
	private nativeFloor = 0
	/** When the picture each native command was planned on was taken, or when the command first came if
	 * the session did not say. */
	private readonly planned = new Map<string, number>()
	/** When a system shortcut last left something else to act on than the rest was planned for. */
	private shortcutFloor = 0
	/** When what was planned was last ended. Nothing planned before it runs, in whatever packet it comes. */
	private ended = 0
	private blind = false
	/** Commands that began while there was no picture to plan them on. */
	private readonly blindBegun = new Set<string>()
	/** Native commands that came after a text command of their packet. */
	private readonly followers = new Set<string>()
	/** The picture time of each native command that says one: the earliest of its updates. */
	private readonly captured = new Map<string, number>()
	/** Whether any command of this session has said a picture time. */
	private dated = false
	/** Until when a command that says no picture time may be of what was stopped. */
	private doubtUntil = 0
	/** The commands that said none and came in that time. */
	private readonly doubted = new Set<string>()
	/** When a task last did not run: keys and text planned until then are not sent. */
	private keysMissed = 0
	/** Until when keys or text that say no picture time may be for that task. */
	private keysDoubtUntil = 0
	/** The commands that said none and came in that time. */
	private readonly keysDoubted = new Set<string>()
	/** The highest microphone turn a message of the session has carried. */
	private turn = 0
	/** When the microphone's level last rose. */
	private heardAt = 0
	/** When the person's latest request began, by their typed words or a new turn of speech. */
	private requestAt = 0
	/** The same two on `performance`'s clock, which orders them against when a command or a task was
	 * taken, also within one millisecond. */
	private heardOrder = 0
	private requestOrder = 0
	/** When the person's words were last typed, on both clocks: a request known to be one, which a turn
	 * heard is not. */
	private typedAt = 0
	private typedOrder = 0
	/** A turn of speech heard after this, on that clock, ends the doubt. */
	private doubtFrom = 0
	/** When the last stop was. */
	private stoppedAt = 0
	/** The person's next request has been under way since that stop. */
	private underWay = false
	/** The commands that first came while it was. */
	private readonly requested = new Set<string>()
	/** The newest picture time any command of this session has said. */
	private newestCapture = 0
	/** Where the last move aimed, until a click is made there. */
	private aimed?: { readonly capturedAt: number; readonly size: LivePictureSize }
	private expiredTurn = 0
	private readonly expiredCaptures = new Set<number>()
	/** The partial commands still kept to match their late end, oldest first. */
	private readonly expiredPartials: string[] = []
	private requireLocalPicture = false
	private inspectAvailable = false
	private review?: {
		deadline: number
		timer: ReturnType<typeof setTimeout>
		/** The checks still open, by their ids. */
		readonly checks: Set<string>
	}

	private get reviewing() {
		return !!this.review
	}

	/** The command that has begun and not ended. */
	get arrivingId(): string | undefined {
		return this.active?.id
	}

	/** Whether a safety check of the service is open. */
	get checking() {
		return this.reviewing
	}

	/** Settles the check named, or all of them when none is. The review ends with the last one. */
	private settleCheck(check: string | undefined) {
		const review = this.review
		if (!review) return
		if (check) review.checks.delete(check)
		else review.checks.clear()
		if (review.checks.size) return
		clearTimeout(review.timer)
		this.review = undefined
		if (this.active?.held) this.watchPartial()
		this.options.checking?.()
	}

	/** A check that does not allow the action drops it and the session goes on. Nothing
	 * streamed during the check runs, and nothing is approved by the check ending this way. */
	private endReview(outcome: SafetyEnd, check?: string, explanation?: string) {
		if (!this.review) return
		this.stopped()
		this.pictureFloor = Math.max(this.pictureFloor, Date.now())
		this.nativeFloor = this.pictureFloor
		this.discardActive()
		this.settleCheck(check)
		if (explanation) this.options.reviewEnded?.(outcome, explanation)
		else this.options.reviewEnded?.(outcome)
	}

	constructor(private readonly options: ScreenVoiceEventsOptions) {}

	/** Native commands run only in a continuous session that can answer them and outside a review. While
	 * a typed question, which is read-only, waits for its answer, only letting go runs: it is always
	 * right. */
	private runsNative(type: unknown, held = false): boolean {
		return (
			typeof type === 'string' &&
			(NATIVE_SCREEN_COMMANDS.has(type) ||
				((type === 'computer.click' || type === 'computer.move') && !!this.options.clicks) ||
				(type === 'computer.move' && !!this.dragging)) &&
			!!this.options.native &&
			!!this.options.interrupted &&
			// Words held for a check are taken in while it is open. Nothing of them goes out until it allows.
			(!this.reviewing || (held && type === 'computer.type')) &&
			(type === 'computer.release' || !this.options.questionPending?.())
		)
	}

	private nativeUpdate(update: unknown): boolean {
		return (
			record(update) &&
			((update.op === 'ready' && record(update.command) && this.runsNative(update.command.type)) ||
				(update.op === 'begin' && this.runsNative(update.command_type)))
		)
	}

	/** Looking closer, speaking to the person and a piece of the command that streams now leave a held
	 * button where it is. What a text command types or runs ends the drag when that is known. */
	private keepsButton(update: unknown, id: string): boolean {
		if (!record(update)) return false
		if (update.op === 'begin')
			return update.command_type === INSPECT_TYPE || update.command_type === COMMAND_TYPE
		if (update.op === 'delta') return this.active?.id === id
		if (update.op !== 'ready' || !record(update.command)) return false
		const { type, text } = update.command
		if (type === INSPECT_TYPE) return true
		if (type !== COMMAND_TYPE || typeof text !== 'string') return false
		if (isAnswer(text)) return true
		const body = this.wrapped(text)
		// A native command written as text is what it would be on its own.
		if (body && !body.words) return HELD_THROUGH.has(body.command.type)
		// Plain words are a written answer. With Full access they are typed, which ends the drag.
		return !this.options.clicks && !/^[[{]/u.test(text)
	}

	/** A system shortcut went to another desktop, or did not open what it was to open, or a key closed the
	 * system search. Pointer commands, keys and text planned on an older picture are not for what is there
	 * now, in whatever packet they come. */
	shortcutChanged(): void {
		this.shortcutFloor = Date.now()
		// Where commands say their picture, one that says none may still be of the screen before.
		if (this.dated) {
			this.doubtUntil = Math.max(this.doubtUntil, this.shortcutFloor + DOUBT_MS)
			this.doubtFrom = Math.max(this.doubtFrom, performance.now())
		}
	}

	/** Whether this native command was planned before the last such shortcut. One of the same millisecond
	 * cannot be told apart, so it counts as before. */
	plannedBeforeShortcut(id: string): boolean {
		return this.plannedBefore(id, this.shortcutFloor)
	}

	/**
	 * The one decision: its own picture time, or else when it came, is not after `floor`; or it says no
	 * picture time and came while that was still in doubt. After that a command without one runs.
	 */
	private plannedBefore(id: string, floor: number, doubted = this.doubted): boolean {
		const at = this.planned.get(id)
		if (floor <= 0 || at === undefined) return false
		return at <= floor || (doubted.has(id) && !this.captured.has(id))
	}

	/** The person's next request is under way, by their speech or their typed words: what comes from
	 * here on is for it. `heard`: only the microphone's level says so, which any loud sound raises, so it
	 * ends no doubt before a message carries a new turn of speech (`turnHeard`). */
	requestUnderWay(heard = false): void {
		this.underWay = true
		if (heard) {
			this.heardAt = Date.now()
			this.heardOrder = performance.now()
			return
		}
		this.requestAt = Date.now()
		this.requestOrder = performance.now()
		this.typedAt = this.requestAt
		this.typedOrder = this.requestOrder
		this.endDoubt()
	}

	/** When the request now known of began, on the machine's clock: typed words, or speech that a
	 * message has carried. */
	get requestedAt(): number {
		return this.requestAt
	}

	/** When the person last began a request, by speech or typed words, on `performance`'s clock. */
	get begunAt(): number {
		return Math.max(this.heardOrder, this.requestOrder)
	}

	/** The microphone turn a message carries. A new one, heard after what put commands in doubt, is the
	 * person's next request: what comes from here on is not doubted. */
	turnHeard(turn: number): void {
		if (!(turn > this.turn)) return
		this.turn = turn
		this.requestAt = Math.max(this.requestAt, this.heardAt)
		this.requestOrder = Math.max(this.requestOrder, this.heardOrder)
		if (this.heardOrder > this.doubtFrom) this.endDoubt()
	}

	private endDoubt(): void {
		this.doubtUntil = 0
		this.keysDoubtUntil = 0
	}

	/** For how long typing that names no picture is still worth waiting for: its picture can show that it
	 * was planned after what ended the rest or missed, or before it. Never past DOUBT_MS after that, and
	 * not once a command has named a picture from after it. */
	pictureWait(id: string): number {
		const ended = Math.max(this.ended, this.shortcutFloor, this.keysMissed)
		return this.captured.has(id) || this.newestCapture > ended
			? 0
			: Math.max(0, ended + DOUBT_MS - Date.now())
	}

	/** The one boundary: nothing planned before `at` runs from here on. A stop sets it, and so does
	 * whatever else outdates what was planned: a command the service takes back, a safety check, a
	 * picture that is back after a gap, a hold or drop that failed. Only a stop also puts commands that
	 * say no picture time in doubt. */
	endPlanned(at = Date.now()): void {
		if (!(at > this.ended)) return
		this.dropHeld()
		this.ended = at
		// Where the last move put the pointer is no place for what is planned from here on.
		this.sceneChanged()
	}

	/**
	 * A stop: Escape, Stop, a spoken stop, a NACK, the person's own input, a gap in the picture, a safety
	 * check that does not allow, or a hold taken from the model. What was planned ends, and until the
	 * person's next request is under way, or a command says a picture from after, and for DOUBT_MS at
	 * most, a command that says no picture time may be of it. After that it runs.
	 */
	stopped(): void {
		const at = Date.now()
		this.stoppedAt = at
		this.underWay = false
		this.endPlanned(at)
		this.doubtUntil = Math.max(this.doubtUntil, at + DOUBT_MS)
		this.doubtFrom = Math.max(this.doubtFrom, performance.now())
	}

	/** Words held for a safety check do not outlive what ends the rest: more of them, on a later
	 * picture, would be typed where the person or the host has gone since. */
	private dropHeld() {
		const active = this.active
		if (!active?.held) return
		active.discard = true
		active.interrupted = true
		active.typing?.drop()
	}

	/** A command did not run. What was planned before now was planned on it having run, so it does not
	 * run either, in whatever message it comes; a command that says no picture time is doubted as after a
	 * stop. It is no stop: the pointer stays where the last move left it. `askedAt`: when what failed was
	 * taken in, on `performance`'s clock. Where the person has begun a request since, only what came
	 * before that one falls, and nothing is doubted. */
	commandFailed(askedAt = performance.now()): void {
		if (this.requestOrder > askedAt) {
			this.ended = Math.max(this.ended, this.requestAt - 1)
			return
		}
		const at = Date.now()
		this.ended = Math.max(this.ended, at)
		this.doubtUntil = Math.max(this.doubtUntil, at + DOUBT_MS)
		this.doubtFrom = Math.max(this.doubtFrom, askedAt)
	}

	/** As `commandFailed`, for a task, which sent nothing: the screen is as it was. Only keys and text
	 * were planned for what it was to focus, so only they fall; a click, a shortcut or another task
	 * stands on its own. `sparedFrom`: from when keys and text are of a request begun since, and do not
	 * fall. Only typed words say that by themselves: a turn heard while the task ran cannot be told from a
	 * cough, and what was sent before the miss was known may be for the task. */
	taskMissed(
		askedAt = performance.now(),
		sparedFrom = this.typedOrder > askedAt ? this.typedAt : undefined,
	): void {
		if (sparedFrom !== undefined) {
			this.keysMissed = Math.max(this.keysMissed, sparedFrom - 1)
			return
		}
		const at = Date.now()
		this.keysMissed = Math.max(this.keysMissed, at)
		this.keysDoubtUntil = at + DOUBT_MS
		this.doubtFrom = Math.max(this.doubtFrom, askedAt)
	}

	/** A click or drag was not made, and what it was planned before had ended when its turn came. Keys and
	 * words are still missed, or they reach what had the keyboard before it. The request that spares
	 * them is one begun since that end. */
	aimMissed(): void {
		this.taskMissed(this.doubtFrom, this.requestAt >= this.ended ? this.requestAt : undefined)
	}

	/** Whether these keys or this text may have been planned for a task that did not run. */
	plannedBeforeMiss(id: string): boolean {
		return this.plannedBefore(id, this.keysMissed, this.keysDoubted)
	}

	/** Whether this command is known to be of after what was last ended: its picture is from later, or,
	 * where it says none, it came once the person's next request was under way. */
	knownAfterEnd(id: string): boolean {
		const taken = this.captured.get(id)
		return taken === undefined ? this.requested.has(id) : taken > this.ended
	}

	/** When what was planned was last ended. */
	get endedAt(): number {
		return this.ended
	}

	/** Whether this command may have been planned before `endPlanned`. */
	plannedBeforeEnd(id: string): boolean {
		return this.plannedBefore(id, this.ended)
	}

	/** Whether its own picture time says that it was planned no later than `floor`. */
	datedNoLaterThan(id: string, floor: number): boolean {
		const taken = this.captured.get(id)
		return taken !== undefined && taken <= floor
	}

	/** Whether this command is surely of before the last stop: its own picture is, and since that stop
	 * the service has planned on a newer one. A command that says no picture time is never taken for it. */
	datedBeforeStop(id: string): boolean {
		return this.newestCapture > this.stoppedAt && this.datedNoLaterThan(id, this.stoppedAt)
	}

	/** Native commands that arrive before the next measured picture are marked `blind`. */
	awaitPicture(): void {
		this.blind = true
	}

	/** The picture was established again at `boundary`, after a gap: nothing planned before it counts. */
	pictureSince(boundary: number): void {
		if (!(boundary > 0) || boundary > Date.now()) return
		this.endPlanned(boundary)
		this.pictureFloor = Math.max(this.pictureFloor, boundary)
		this.nativeFloor = Math.max(this.nativeFloor, boundary)
	}

	/** The person asked again after a request that got no reply: as after a gap, nothing planned
	 * before counts, and neither does work of that time which no picture was needed for. */
	askedAgain(at: number): void {
		this.pictureSince(at)
	}

	/** Something else than the model's own input changed the screen: where its last move put the
	 * pointer is no place on what is there now. */
	sceneChanged(): void {
		this.nativePointer = undefined
		this.movedTo = undefined
		this.aimed = undefined
	}

	/** A move was answered. Only one that ran put the pointer where it said: otherwise it stays where the
	 * last one that did left it. */
	moveAnswered(to: DisplayPoint, ran: boolean): void {
		if (ran) {
			this.movedTo = to
			return
		}
		this.unmade.add(to)
		if (this.nativePointer !== to) return
		this.nativePointer = this.movedTo
		this.aimed = undefined
	}

	/** Undefined for the point of a move that did not run: nothing planned to follow it goes there. */
	reached(point: DisplayPoint | undefined): DisplayPoint | undefined {
		return point && this.unmade.has(point) ? undefined : point
	}

	/** An answered command is never planned again, and nothing is left of it to stop. */
	forget(id: string): void {
		this.planned.delete(id)
		this.captured.delete(id)
		this.doubted.delete(id)
		this.keysDoubted.delete(id)
		this.requested.delete(id)
		this.blindBegun.delete(id)
		if (this.seen.get(id) === 'reserved') this.seen.set(id, 'answered')
	}

	/** The work was interrupted: nothing planned on an earlier picture places a pointer, and the command
	 * still arriving is dropped. When it ends it is answered as interrupted where the person did it
	 * (`byPerson`), and as stale otherwise. */
	interrupt(byPerson = false): void {
		if (this.phase === 'closed') return
		this.pictureFloor = Math.max(this.pictureFloor, Date.now())
		this.nativeFloor = this.pictureFloor
		this.discardActive(byPerson ? 'user_input' : 'stale_context')
		this.markInterrupted(byPerson)
	}

	/** The command still arriving, and those that ran out of time and may still end, were interrupted. */
	private markInterrupted(byPerson = false) {
		const commands = [this.active, ...this.seen.values()]
		for (const command of commands) {
			if (typeof command !== 'object') continue
			command.interrupted = true
			if (byPerson) command.byPerson = true
		}
	}

	/** The picture time this native command said, if it said one. */
	capturedAt(id: string): number | undefined {
		return this.captured.get(id)
	}

	/** The person used the computer: no picture from before counts, and no input planned on one is sent.
	 * `still`: the same stretch of use goes on or ends. It is one stop, so a request of theirs that got
	 * under way during it is not doubted again. */
	personActed(still = false): void {
		this.retirePictures()
		if (still && this.underWay) this.endPlanned()
		else this.stopped()
	}

	/** When the picture this native command was planned on was taken. */
	plannedAt(id: string): number | undefined {
		return this.planned.get(id)
	}

	/** The earliest picture time any update of the command names; for one that names none, when it first
	 * came. */
	private notePlanned(id: string, capture: unknown) {
		const taken = screenCaptureTime(capture)
		const now = Date.now()
		const at = Math.min(taken ?? now, now)
		if (taken !== undefined) {
			this.captured.set(id, Math.min(this.captured.get(id) ?? at, at))
			this.dated = true
			this.newestCapture = Math.max(this.newestCapture, at)
			// A picture from after what was last ended ends the doubt.
			if (at > Math.max(this.ended, this.shortcutFloor)) this.doubtUntil = 0
			if (at > this.keysMissed) this.keysDoubtUntil = 0
		} else if (!this.planned.has(id)) {
			if (now < this.doubtUntil) this.doubted.add(id)
			if (now < this.keysDoubtUntil) this.keysDoubted.add(id)
		}
		if (this.underWay && !this.planned.has(id)) this.requested.add(id)
		this.planned.set(id, this.captured.get(id) ?? Math.min(this.planned.get(id) ?? at, at))
	}

	private queueNative(
		id: string,
		command: Record<string, unknown>,
		batch: CommandBatch,
		update: Record<string, unknown>,
		/** The picture what arrived of a drawing was placed on. */
		placedOn?: LivePictureSize,
	) {
		this.notePlanned(id, update.input_video_capture_ntp_ms)
		if (batch.results.length) this.followers.add(id)
		const type = command.type
		// One that is not to run changes nothing on its way: not where the pointer is, not what was aimed
		// at, and no drag that runs now.
		if (this.plannedBeforeEnd(id)) {
			batch.natives.push({ id, command })
			return
		}
		if (typeof type === 'string' && DRAWING_SCREEN_COMMANDS.has(type)) {
			// It moves no pointer and is no part of a drag. It only needs the picture it was placed on.
			const capture = update.input_video_capture_ntp_ms
			const current =
				capture === undefined || sentScreenCapture(capture, this.nativeFloor) !== undefined
			// An end that names no picture of its own is measured on the one it began on: a sharper
			// picture may have been sent since.
			const size = capture === undefined ? (placedOn ?? this.measured) : this.measured
			batch.natives.push({
				id,
				command,
				...(this.measured && size && current ? { picture: size } : {}),
			})
			return
		}
		const during = this.dragging
		if (during && type === 'computer.move') {
			// A point of the drag's path, placed on its own picture. The pointer is where the drag's
			// moves put it, which is where it is once the drag releases.
			const placed =
				this.measured && this.options.interrupted && !this.reviewing
					? liveDragPoint(update, this.measured, this.nativeFloor, this.nativePointer)
					: undefined
			this.nativePointer = placed?.at
			batch.natives.push({ id, command, ...(placed ? { pointer: placed.at } : {}), drag: during })
			return
		}
		if (type === 'computer.click') {
			this.clickCapture = update.input_video_capture_ntp_ms
			// What the move aimed at may be gone: the picture was lost, resized or left behind since then.
			const aimed = this.aimed
			this.aimed = undefined
			if (
				aimed &&
				(aimed.capturedAt < this.nativeFloor ||
					aimed.size.width !== this.measured?.width ||
					aimed.size.height !== this.measured?.height)
			)
				this.nativePointer = undefined
		}
		if (type === 'computer.move') {
			// The pointer goes where the move says, on the move's own picture, and is answered. A
			// move may also be an offset from where the pointer is.
			const placed = this.measured
				? liveDragPoint(update, this.measured, this.nativeFloor, this.nativePointer)
				: undefined
			this.nativePointer = placed?.at
			this.aimed =
				placed && this.measured ? { capturedAt: placed.capturedAt, size: this.measured } : undefined
			batch.natives.push({ id, command, ...(placed ? { pointer: placed.at } : {}) })
			return
		}
		// A drag starts a recording; a second one while it records does not start another. The release
		// ends it, and so does anything else but a pause.
		if (type === 'computer.drag') this.dragging ||= ++this.drags
		else if (type !== 'computer.sleep' && type !== 'computer.wait') this.dragging = 0
		const drag = during || this.dragging
		batch.natives.push({
			id,
			command,
			...(this.nativePointer ? { pointer: this.nativePointer } : {}),
			...(drag ? { drag } : {}),
		})
	}

	/** Types the words of a typing command as they come, instead of waiting for its end. The body is the
	 * words themselves, or the object that holds them. */
	private streamTyping(active: ActiveCommand, batch: CommandBatch) {
		// A whole envelope that would not run as a complete command, as one that names an app or a
		// modifier, types nothing more.
		const refused = typedText(active.text) !== undefined && !nativeInText(active.text)
		if (active.typing) {
			const text = streamedTyping(active.text) ?? plainWords(active.text, true)
			if (refused) active.typing.drop(MISAIMED)
			else if (text !== undefined) active.typing.update(text)
			return
		}
		if (active.type !== COMMAND_TYPE || active.discard || this.pointer || refused) return
		if (!this.options.clicks || !this.runsNative('computer.type', active.held)) return
		const text = streamedTyping(active.text) ?? plainWords(active.text, true)
		if (!text) return
		active.typing = new LiveTyping(text)
		this.notePlanned(active.id, active.captureNtp)
		if (batch.results.length) this.followers.add(active.id)
		if (this.dragging) this.endDragging(batch)
		batch.natives.push({
			id: active.id,
			command: { type: 'computer.type', text },
			typing: active.typing,
		})
	}

	/** A native command that came as the text of a text command. It is a complete command that says what
	 * to do, so it runs exactly as it would have on its own, on its own picture. With Full access a body
	 * that is no object is the words to type, and runs as a typing command. */
	private runsWrapped(
		active: NonNullable<ScreenVoiceEvents['active']>,
		wrapper: Record<string, unknown>,
		batch: CommandBatch,
		update: Record<string, unknown>,
	): boolean {
		const { text } = wrapper
		if (
			active.type !== COMMAND_TYPE ||
			active.discard ||
			this.pointer ||
			typeof text !== 'string' ||
			(active.text && active.text !== text)
		)
			return false
		const body = this.wrapped(text, wrapper.confirm)
		if (!body || !this.runsNative(body.command.type, active.held)) return false
		this.queueWrapped(active.id, body, batch, update)
		return true
	}

	/** What the body of a text command says to do: with Full access a body that is no object is words to
	 * type, and otherwise it can be a native command. */
	private wrapped(
		text: unknown,
		confirm?: unknown,
	): { command: Record<string, unknown>; words: boolean } | undefined {
		if (typeof text !== 'string') return
		const words = this.options.clicks ? plainWords(text) : undefined
		const command =
			words === undefined ? nativeInText(text) : { type: 'computer.type', text: words }
		if (!command) return
		// A mark on the envelope is not dropped unsaid: what it is on is asked about, or refused.
		return {
			command: confirm === true ? { ...command, confirm } : command,
			words: words !== undefined,
		}
	}

	private queueWrapped(
		id: string,
		{ command, words }: { command: Record<string, unknown>; words: boolean },
		batch: CommandBatch,
		update: Record<string, unknown>,
	) {
		this.queueNative(id, command, batch, {
			op: 'ready',
			command_id: id,
			input_video_capture_ntp_ms: update.input_video_capture_ntp_ms,
			command,
		})
		if (!words) this.diagnose('screenNativeInText')
	}

	/** Whatever ends a recording drag here, other than a native command, ends it in the host after
	 * the native commands handed over before it. */
	private endDragging(batch?: CommandBatch) {
		const drag = this.dragging
		if (!drag) return
		this.dragging = 0
		if (batch) batch.dragEnded = { drag, at: batch.natives.length }
		else this.options.dragEnded?.(drag)
	}

	/** A drag ended by a packet whose native commands are not handed over still ends. */
	private dragOver(batch: CommandBatch) {
		const ended = batch.dragEnded
		batch.dragEnded = undefined
		if (ended && this.isReady()) this.options.dragEnded?.(ended.drag, batch.run)
	}

	/** The host dropped the drag itself: an interruption, a picture gap, Escape. */
	endDrag(): void {
		this.dragging = 0
	}

	get idle() {
		return this.isReady() && !this.active && !this.reviewing && !this.pointer
	}

	pictureGap() {
		this.requireLocalPicture = true
		this.stopped()
		this.blind = true
		this.retirePictures()
	}

	/** Capture times are NTP converted to Unix milliseconds. Keep the wire
	 * sequence intact while draining any move from before the UI changed. */
	retirePictures(ownClick = false) {
		this.pictureFloor = Math.max(this.pictureFloor, Date.now())
		if (!ownClick) this.nativeFloor = this.pictureFloor
		if (this.pointer) {
			this.pointer.rejection ??= 'voiceIntentPoint'
			this.pointer.size = undefined
			this.pointer.context = undefined
			this.pointer.pair = undefined
			const click = this.pointer.clickId
			this.pointer.clickId = undefined
			if (click) this.skipTexts([click])
		}
	}

	/** The updates of a packet that can still say something. One for a command that already ended
	 * changes nothing and gets no second answer; a cancellation is read on its own. */
	private freshUpdates(updates: unknown[]): unknown[] {
		const ended = new Set<string>()
		const fresh = updates.filter((update) => {
			if (!record(update) || typeof update.command_id !== 'string') return true
			const id = update.command_id
			if (update.op !== 'cancelled') {
				const state = this.seen.get(id)
				if (
					ended.has(id) ||
					(typeof state === 'string' &&
						state !== 'unknown' &&
						state !== 'task' &&
						id !== this.active?.id)
				)
					return false
			}
			if (update.op === 'ready' || update.op === 'cancelled') ended.add(id)
			return true
		})
		if (fresh.length < updates.length) this.diagnose('screenReplay')
		return fresh
	}

	/**
	 * A cancellation that names a command which is neither streaming nor a pending pointer. True when
	 * there is nothing left to stop: it never came, it was an inspect, or it was already answered.
	 */
	private cancelledOther(id: unknown): boolean {
		if (typeof id !== 'string' || id === this.active?.id || this.pendingPointerId(id)) return false
		const state = this.seen.get(id)
		if (state === undefined || state === 'unknown' || state === 'task') {
			this.seen.set(id, 'reserved')
			return true
		}
		// A detail looked at between two legs of a drag was taken back: the button does not wait for it.
		if (id === this.lookedOnDrag?.id) {
			if (this.lookedOnDrag.drag === this.dragging) this.endDragging()
			this.lookedOnDrag = undefined
		}
		if (
			state === 'answered' ||
			state === 'inspect' ||
			state === 'publishedAnswer' ||
			state === 'droppedTask'
		)
			return true
		return state === 'reserved' && this.options.cancelled?.(id) === false
	}

	/** Consume a terminal notice only once. A task that could have run
	 * or been offered for approval is never eligible for this exception. */
	private retireNotice(id: unknown) {
		if (typeof id !== 'string' || this.reviewing || !this.options.interrupted) return false
		const state = this.seen.get(id)
		if (state !== 'publishedAnswer' && state !== 'droppedTask' && typeof state !== 'object')
			return false
		this.seen.set(id, 'reserved')
		return true
	}

	/** `measured` is false when the renderer sent no size: then the picture is missing for that,
	 * whether or not a local turn is bound too. `size` places native moves, which are bound to their
	 * picture and never to an utterance: one can come while the person still speaks. */
	receive(
		raw: unknown,
		picture?: PictureContext,
		missingTurn = false,
		livePicture?: LiveSelectionPicture,
		measured = true,
		size: LivePictureSize | undefined = picture?.size,
	) {
		if (this.phase === 'closed') return
		this.measured = size
		if (size) this.blind = false
		if (this.review && performance.now() >= this.review.deadline) this.endReview('expired')
		// An overdue ready update can reach the event loop before its timer.
		if (
			(this.pointer && performance.now() >= this.pointer.deadline) ||
			(this.active?.deadline !== undefined && performance.now() >= this.active.deadline)
		) {
			this.expirePartial()
			if (!this.isReady()) return
		}
		// The service's memory updates are longer than any command of ours may be.
		const long = typeof raw === 'string' && raw.length > MAX_EVENT_LENGTH
		if (long && raw.length > MAX_MEMORY_EVENT_LENGTH) return this.fail('limit')
		const event = decode(raw)
		if (long && !memoryUpdate(event)) return this.fail('limit')
		if (!event || typeof event.type !== 'string') {
			if (this.phase === 'opening') return this.fail('handshake')
			return this.protocol('screenEnvelope')
		}
		// Noted before anything is decided, so that the log names what came even when it ends the session.
		if (event.type === 'session.closed') {
			this.diagnose('screenEndClosed')
			this.diagnose(`closeReason.${closeReason(event.reason)}`)
		} else if (event.type === 'error') {
			this.diagnose('screenEndError')
			this.diagnoseError(event)
		} else if (SCREEN_LIFECYCLE_EVENTS.has(event.type)) this.diagnose('screenEventLifecycle')
		// The service commits its memory whenever it likes, also before the session is ready.
		if (memoryUpdate(event)) return this.options.memory?.(event)
		const lost = this.options.memory ? historyFailure(event) : undefined
		if (lost) return this.historyLost(lost)
		// Asked before the session is ready, it does not end it.
		if (this.options.memory && this.phase === 'opening' && MEMORY_REQUESTS.has(event.type)) {
			this.askedMemory = true
			return this.noteUnknownEvent(event.type)
		}
		if (
			endedBeforeReady.has(event.type) &&
			(this.phase === 'opening' || !this.options.interrupted)
		) {
			// By its reason, an expired or server-closed session is not a lost connection.
			const ordinary =
				event.type.endsWith('hangup') ||
				(event.type === 'session.closed' &&
					(event.reason === 'expired' || event.reason === 'server_closed'))
			if (event.type === 'session.closed') this.noteClose(event.reason)
			else if (ordinary || refusal(event)) this.outcome = 'never'
			// A used-up allowance met before the session is ready says when it comes back, where told.
			const spent =
				record(event.error) && event.error.code === 'rate_limit_exceeded'
					? refusalReset(event.error)
					: undefined
			if (spent !== undefined) return this.fail('limit', spent)
			return this.fail(ordinary ? 'ended' : 'transport')
		}
		if (event.type === 'session.closed') return this.sessionClosed(event.reason)
		if (event.type === 'error') return this.serverError(event)
		// An event type that is not known ends nothing; it was noted above.
		if (SCREEN_LIFECYCLE_EVENTS.has(event.type)) return

		if (this.phase === 'opening') {
			if (
				event.type !== 'session.created' ||
				!record(event.session) ||
				event.session.id !== this.options.id ||
				!this.options.id
			) {
				return this.fail('handshake')
			}
			if (this.options.created && !this.options.created(event)) return this.historyLost('lost')
			this.phase = 'ready'
			const computer = event.session.computer
			this.inspectAvailable = record(computer) && computer.inspect === true
			this.options.connected?.()
			return
		}
		if (event.type === 'session.created') return this.protocol('screenReplay')
		if (event.type === 'input.accepted') {
			// A delivery acknowledgement is not a reply or permission to perform work.
			if (
				event.delivery === 'inference_transport' &&
				typeof event.client_event_id === 'string' &&
				event.client_event_id.trim()
			)
				this.options.accepted?.(event.client_event_id)
			return
		}
		// A notification about a picture is neither a request nor an action receipt.
		if (event.type === 'computer.inspect.started') return
		if (event.type === 'computer.input.nack' || event.type === 'computer.command.cancelled') {
			if (!this.options.interrupted) return this.fail('interrupted')
			// A late notice for a published answer or a proven dropped task cannot
			// revoke a new utterance. Consume it once; ordinary tasks stay reserved.
			if (event.type === 'computer.command.cancelled' && this.retireNotice(event.command_id))
				return 'late-answer' as const
			// One that names another command than the one streaming stops only what still has to run.
			if (event.type === 'computer.command.cancelled' && this.cancelledOther(event.command_id))
				return 'late-answer' as const
			const named = event.type === 'computer.command.cancelled' ? event.command_id : undefined
			const takenBack = typeof named === 'string' ? named : this.active?.id
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			this.nativeFloor = this.pictureFloor
			// NACK invalidates any partial. Still consume the remainder, but never publish it.
			if (
				event.type === 'computer.command.cancelled' &&
				!this.pendingPointerId(event.command_id) &&
				(event.command_id === undefined || event.command_id === this.active?.id)
			) {
				this.dropPointer('stale_context')
				this.clearActive()
			} else {
				this.discardActive()
				this.markInterrupted()
			}
			// A NACK is a stop. A command the service takes back is not: only what was planned ends.
			if (event.type === 'computer.input.nack') {
				this.stopped()
				this.options.interrupted()
			} else this.options.interrupted(takenBack === undefined ? [] : [takenBack])
			return
		}

		if (event.type === 'computer.safety.started') {
			// A check that starts during another one continues the same review. A lost
			// finish must not discard every later answer: the review then ends, and never approves.
			const reviewing = this.reviewing
			const checks = this.review?.checks ?? new Set<string>()
			const check = checkName(event.check_id)
			if (check) checks.add(check)
			clearTimeout(this.review?.timer)
			this.review = {
				checks,
				deadline: performance.now() + PARTIAL_TIMEOUT_MS,
				timer: setTimeout(() => this.endReview('expired'), PARTIAL_TIMEOUT_MS),
			}
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			this.nativeFloor = this.pictureFloor
			if (!reviewing) {
				const active = this.active
				const arriving =
					active?.type === COMMAND_TYPE &&
					!active.discard &&
					!active.interrupted &&
					!active.oversized &&
					!this.pointer
				const held = this.options.holdTyping?.(arriving) === true
				if (active && arriving && held) {
					active.held = true
					// The time the check takes is not the command's own: see `settleCheck`.
					if (active.deadline !== undefined)
						active.left = Math.max(0, active.deadline - performance.now())
					clearTimeout(active.timer)
					active.timer = undefined
					active.deadline = undefined
				}
			}
			if (!this.active?.held) this.discardActive()
			this.endDragging()
			this.options.invalidate?.()
			if (!reviewing) this.options.checking?.()
			return
		}
		if (event.type === 'computer.safety.finished') {
			const check = checkName(event.check_id)
			if (event.outcome === 'allowed') this.settleCheck(check)
			else if (SAFETY_ENDS.has(event.outcome))
				this.endReview(
					event.outcome as SafetyEnd,
					check,
					event.outcome === 'blocked' ? checkExplanation(event.explanation) : undefined,
				)
			else this.fail('safety')
			return
		}
		if (event.type !== 'computer.commands') {
			// The title of the work is read by whoever owns the session.
			if (event.type !== 'computer.label.updated') this.noteUnknownEvent(event.type)
			return
		}
		const seq = event.batch_seq
		if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1)
			return this.protocol('screenSequence')
		if (seq !== this.nextBatch)
			return this.protocol(seq < this.nextBatch ? 'screenReplay' : 'screenSequence')
		if (!Array.isArray(event.updates) || event.updates.length === 0)
			return this.protocol('screenEnvelope')
		if (event.updates.length > MAX_UPDATES) return this.fail('limit')
		this.nextBatch++
		// Even after an unrecognized intent, check every envelope and advance the wire
		// state. A later protocol error or replay still closes the session.
		const batch: CommandBatch = {
			atomicInspect: false,
			began: false,
			label: false,
			completed: 0,
			expired: 0,
			inert: false,
			results: [],
			natives: [],
			run: { broken: false },
			texts: [],
		}
		const fresh = this.freshUpdates(event.updates).filter((update) => !this.taskUpdate(update))
		if (!fresh.length) return
		const updates = this.pointerPrefix(fresh, batch, picture, missingTurn)
		// A move that only aimed still runs, and is answered.
		if (!updates?.length) return this.handOver(batch)
		// The move already bound the whole selection to its utterance. Its
		// streamed name may arrive after the speaker has started another one.
		const namingPointer = !!this.pointer
		const priorId = this.active?.id
		this.reading = batch
		for (const update of updates) {
			const failure = this.update(update, batch, picture, livePicture, missingTurn && measured)
			if (failure === 'limit' || failure === 'interrupted') return this.fail(failure)
			if (failure) return this.protocol(failure)
		}
		// A delayed packet containing only retired IDs cannot cancel or
		// rebind the current partial. Mixed packets remain inert below.
		if (batch.expired === updates.length && !batch.recovered) {
			this.dragOver(batch)
			return this.skipTexts(batch.texts)
		}
		this.watchPartial()
		if (batch.recovered) this.diagnose(batch.recovered)
		// An isolated unknown completion cannot answer a pending read-only
		// question. Keep waiting on its original deadline. Its ID and picture
		// have already been retired. Mixed packets still invalidate below.
		if (
			batch.recovered === 'screenDroppedUnknownReady' &&
			fresh.length === 1 &&
			this.options.questionPending?.()
		)
			return this.dragOver(batch)
		// A stop stops whatever else its message holds and whatever becomes of that: it is taken out of it
		// and heard whole, after the native commands that it ends were handed over.
		const stops = this.options.interrupted
			? batch.results.filter(({ value }) => value.kind === 'stop')
			: []
		if (stops.length) {
			batch.results = batch.results.filter(({ value }) => value.kind !== 'stop')
			batch.texts = batch.texts.filter((id) => !stops.some((stop) => stop.id === id))
		}
		const hearStops = () => {
			for (const { id, value, clickId } of stops) {
				if (!this.isReady()) return
				this.options.publishing?.(id)
				if (clickId) this.options.result(value, clickId)
				else this.options.result(value)
			}
		}
		if (batch.takenBack) {
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			this.nativeFloor = this.pictureFloor
			this.discardActive()
			this.options.interrupted?.(batch.takenBack)
			// Nothing else of the packet runs either. The renderer drops the one the service cancelled.
			this.skipTexts(
				[
					...batch.texts,
					...batch.natives.map(({ id }) => id),
					...(batch.inspect ? [batch.inspect.id] : []),
				],
				'stale_context',
			)
			hearStops()
			return
		}
		// Native commands run in order, each answered on its own. The text intents of the same
		// packet are published below, in the same turn of the event loop.
		this.handOver(batch)
		hearStops()
		// Only a standalone ready request can affect the current sender. It
		// cannot consume a local utterance or authorize a neighboring command.
		if (
			batch.inspect &&
			batch.completed === 1 &&
			!this.active &&
			!batch.unrecognized &&
			!batch.inert
		) {
			const ntp = batch.inspect.capture
			const captured = sentScreenCapture(ntp, this.pictureFloor)
			if (
				this.reviewing ||
				!this.inspectAvailable ||
				typeof ntp !== 'number' ||
				captured === undefined
			) {
				if (batch.atomicInspect) this.diagnose('screenDroppedInspect')
				this.skipTexts(
					[batch.inspect.id],
					captured === undefined ? 'stale_context' : 'execution_failed',
				)
				return
			}
			this.pictureFloor = captured
			this.seen.set(batch.inspect.id, 'inspect')
			if (this.dragging) this.lookedOnDrag = { id: batch.inspect.id, drag: this.dragging }
			this.options.inspect?.({
				sessionId: this.options.id,
				commandId: batch.inspect.id,
				captureNtp: ntp,
			})
			return
		}
		// A detail request that does not stand alone is never forwarded.
		if (batch.inspect) this.skipTexts([batch.inspect.id], 'execution_failed')
		if (batch.atomicInspect && this.options.interrupted) {
			// An atomic detail request sharing a packet is not standalone. Never
			// forward a neighboring answer or let a partial finish as an action.
			batch.inert = true
			if (!this.reviewing && (batch.results.length || this.active))
				batch.unrecognized ??= 'voiceIntentBatch'
			if (!batch.recovered) this.diagnose('screenDroppedInspect')
		}
		// A task must stand alone, including when a neighboring command crosses
		// the batch boundary. Never dispatch it before checking the whole batch.
		const mixedTask =
			(batch.completed > 1 || this.active !== undefined) &&
			batch.results.some(({ value }) => value.kind !== 'reply' && value.kind !== 'clarify')
		// A completed task and a later text command can straddle a video gap.
		// Never publish that task; preserve only the subsequent read-only answer.
		const [first, ...later] = batch.results
		if (
			this.options.interrupted &&
			mixedTask &&
			!batch.inert &&
			!batch.unrecognized &&
			!batch.label &&
			!batch.inspect &&
			!namingPointer &&
			first?.value.kind === 'task' &&
			later.every(({ value }) => value.kind === 'reply' || value.kind === 'clarify') &&
			(!this.active || (this.active.type === COMMAND_TYPE && this.active.beganAfterResult)) &&
			(later.length > 0 || !!this.active)
		) {
			this.seen.set(first.id, 'droppedTask')
			this.skipTexts([first.id])
			this.options.invalidate?.()
			for (const { id, value } of later) {
				if (!this.isReady()) return
				this.seen.set(id, 'publishedAnswer')
				this.options.publishing?.(id)
				this.options.result(value)
			}
			return
		}
		if (batch.inert || batch.unrecognized || mixedTask) {
			// Drain an adjacent partial without publishing it. An inert command split
			// across batches is reported only after its matching ready arrives.
			if (this.active?.type === COMMAND_TYPE || batch.recovered) this.discardActive()
			// A rejected completion still belongs to its original begin.
			if (!namingPointer && (batch.began || !priorId)) this.options.invalidate?.()
			// Answered first: a typed question is still pending here, and its commands are never asked for again.
			// A text refused for a reason of its own is answered by it. Any other was readable and did not run
			// only because of its packet: stale when that was the picture, otherwise failed, since what
			// could not be read was another command.
			const packet =
				textSkip(batch.unrecognized ?? (mixedTask ? 'voiceIntentBatch' : undefined)) ===
				'stale_context'
					? 'stale_context'
					: 'execution_failed'
			for (const id of batch.texts) this.skipTexts([id], batch.refusals?.get(id) ?? packet)
			if (this.isReady() && (batch.unrecognized || (mixedTask && !batch.inert)))
				this.options.unrecognized?.(batch.unrecognized ?? 'voiceIntentBatch')
			return
		}
		// One packet can finish a prior reply and begin the next one. Keep
		// the first reply bound to its original local microphone turn.
		const continues = batch.began && priorId !== undefined && batch.results[0]?.id === priorId
		if (batch.began && !continues && !namingPointer) this.options.invalidate?.()
		for (const { id, value, clickId } of batch.results) {
			if (!this.isReady()) return
			if (value.kind === 'reply' || value.kind === 'clarify') this.seen.set(id, 'publishedAnswer')
			this.options.publishing?.(id)
			if (clickId) this.options.result(value, clickId)
			else this.options.result(value)
			if (continues && id === priorId && this.isReady()) this.options.invalidate?.()
		}
	}

	private handOver(batch: CommandBatch) {
		// The host ends a drag in its place: after what came before its end, before what came after.
		const at = batch.dragEnded?.at ?? batch.natives.length
		this.handOverNatives(batch.natives.slice(0, at), batch.run)
		this.dragOver(batch)
		this.handOverNatives(batch.natives.slice(at), batch.run)
	}

	private handOverNatives(natives: readonly NativeReady[], run: NativeRun) {
		if (!natives.length || !this.isReady()) return
		this.options.native?.(
			natives.map((native) => ({
				...native,
				...(this.blind || this.blindBegun.delete(native.id) ? { blind: true as const } : {}),
				...(this.followers.delete(native.id) ? { behind: true as const } : {}),
			})),
			run,
		)
	}

	/** Move, click and a streamed name can straddle any number of packets.
	 * Only the text parser can publish an intent, after the entire packet
	 * passes validation. Reserve each pointer ID even if its picture is unusable. */
	private pointerPrefix(
		updates: unknown[],
		batch: CommandBatch,
		picture: PictureContext | undefined,
		missingTurn: boolean,
	): unknown[] | undefined {
		// With Full access a move and a click are commands of their own, run at once and in order
		// wherever they come in a packet. No name completes them.
		// During a safety check none of them runs, and each is read on its own all the same.
		if (this.runsNative('computer.click') || (this.reviewing && this.options.clicks)) {
			this.dropPointer('execution_failed')
			return updates
		}
		let i = 0
		const first = updates[0]
		// While a drag records, a move is a point of its path, never an aim for a click or a name.
		if (
			!this.dragging &&
			!this.active &&
			!this.pointer &&
			record(first) &&
			first.op === 'ready' &&
			record(first.command) &&
			first.command.type === 'computer.move'
		) {
			const moveId = this.reservePointer(first)
			if (!moveId) return
			this.pointer = {
				moveId,
				turn: picture?.turn,
				deadline: performance.now() + PARTIAL_TIMEOUT_MS,
				size: this.options.interrupted && !this.reviewing ? this.measured : undefined,
				context: this.options.interrupted && !this.reviewing ? picture : undefined,
				move: first,
				timer: setTimeout(() => {
					if (this.pointer?.moveId === moveId) this.expirePartial()
				}, PARTIAL_TIMEOUT_MS),
			}
			this.options.invalidate?.()
			i++
		}
		const hint = this.pointer
		if (!hint) return updates
		// A lost or resized picture, or a review, leaves the move with nothing to be placed on.
		if (
			hint.size?.width !== this.measured?.width ||
			hint.size?.height !== this.measured?.height ||
			this.reviewing
		)
			hint.size = undefined
		const original = hint.context
		const turnLost = missingTurn || (original && picture && original.turn !== picture.turn)
		if (
			turnLost ||
			!picture ||
			!original ||
			original.size.width !== picture.size.width ||
			original.size.height !== picture.size.height ||
			this.reviewing
		) {
			// Preserve the first broken boundary. A later packet can neither
			// restore the pair nor turn a lost utterance into a picture error.
			hint.rejection ??= turnLost ? 'voiceIntentPointTurn' : 'voiceIntentPoint'
			hint.context = undefined
			hint.pair = undefined
		}
		if (i === updates.length) {
			return
		}
		if (hint.move) {
			const click = updates[i++]
			// A move followed by a native command only places the pointer.
			if (this.nativeUpdate(click)) {
				this.runHintMove(hint, batch)
				this.clearPointer()
				return updates.slice(i - 1)
			}
			if (
				!record(click) ||
				click.op !== 'ready' ||
				!record(click.command) ||
				click.command.type !== 'computer.click'
			) {
				return this.discardPointerBatch(updates.slice(i - 1), batch, 'screenPointerClick')
			}
			const clickId = this.reservePointer(click)
			if (!clickId) return
			hint.pair = livePointerPair([hint.move, click], hint.context?.size, this.pictureFloor)
			if (!hint.pair) hint.rejection ??= 'voiceIntentPoint'
			hint.clickId = clickId
			this.runHintMove(hint, batch)
		}
		if (i === updates.length) return
		const name = updates.slice(i)
		const head = name[0]
		if (
			!record(head) ||
			!name.every(
				(u, index) =>
					record(u) &&
					u.command_id === head.command_id &&
					(index === 0 && !this.active
						? u.op === 'begin' && u.command_type === COMMAND_TYPE
						: u.op === 'delta' || u.op === 'ready' || u.op === 'cancelled'),
			)
		) {
			return this.discardPointerBatch(name, batch, 'screenPointerName')
		}
		return name
	}

	/** The move that aimed for what comes next is used up: it places the pointer and is answered, as
	 * every move is. */
	private runHintMove(hint: PointerHint, batch: CommandBatch) {
		const { move, moveId } = hint
		if (!move || !record(move.command)) return
		hint.move = undefined
		if (
			hint.size &&
			this.options.native &&
			this.options.interrupted &&
			!this.reviewing &&
			!this.options.questionPending?.()
		)
			return this.queueNative(moveId, move.command, batch, move)
		this.nativePointer = undefined
		this.skipTexts([moveId], 'stale_context')
	}

	/** Gives the aim up. What of it still waits for an answer gets one, but not `cancelled`, which the
	 * service took back. */
	private dropPointer(answer: TextSkip, cancelled?: unknown) {
		const hint = this.pointer
		if (!hint) return
		this.clearPointer()
		const owed = [hint.move ? hint.moveId : undefined, hint.clickId]
		this.skipTexts(
			owed.filter((id): id is string => id !== undefined && id !== cancelled),
			answer,
		)
	}

	/** The command that names the click is complete: from here on the click goes with its answer. */
	private takeHint(commandId: string): PointerHint | undefined {
		const hint = this.pointer
		this.clearPointer()
		if (hint?.clickId) this.options.paired?.(commandId, hint.clickId)
		return hint
	}

	/** An abandoned aim or an extra neighboring command cannot supply a
	 * target. Validate all remaining updates, but publish none of this batch. */
	private discardPointerBatch(
		updates: unknown[],
		batch: CommandBatch,
		code: 'screenPointerClick' | 'screenPointerName',
	): unknown[] | undefined {
		const [head] = updates
		if (
			!this.options.interrupted ||
			!record(head) ||
			!(
				head.op === 'begin' ||
				head.op === 'ready' ||
				head.op === 'cancelled' ||
				(this.active && head.op === 'delta')
			)
		) {
			this.protocol(code)
			return
		}
		// A terminal notice for this very move/click goes through the
		// interruption path in update, with the entire batch still checked.
		if (head.op !== 'cancelled' || !this.pendingPointerId(head.command_id)) this.abandonHint(batch)
		return updates
	}

	private pendingPointerId(id: unknown) {
		return (
			typeof id === 'string' &&
			(id === this.pointer?.move?.command_id || id === this.pointer?.clickId)
		)
	}

	private abandonHint(batch: CommandBatch) {
		const capture =
			this.pointer?.pair?.capturedAt ??
			recentScreenCapture(this.pointer?.move?.input_video_capture_ntp_ms, this.pictureFloor)
		if (capture !== undefined) this.pictureFloor = Math.max(this.pictureFloor, capture)
		batch.unrecognized = this.pointer?.rejection ?? 'voiceIntentPoint'
		this.dropPointer('execution_failed')
		this.discardActive()
		batch.recovered ??= 'screenDroppedPointer'
		batch.inert = true
	}

	private reservePointer(update: Record<string, unknown>) {
		const id = update.command_id
		if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(id))
			return this.protocol('screenCommandId')
		if (this.seen.has(id)) return this.protocol('screenReplay')
		this.seen.set(id, 'reserved')
		return id
	}

	private isReady(): boolean {
		return this.phase === 'ready'
	}

	/** Only continuous sessions can wait indefinitely. Typed questions already
	 * have a whole-request deadline. Deltas never extend the original budget. */
	private watchPartial() {
		const active = this.active
		if (!active || !this.options.interrupted || active.timer !== undefined) return
		if (this.review && active.held) return
		const left = active.left ?? PARTIAL_TIMEOUT_MS
		active.left = undefined
		active.deadline = performance.now() + left
		active.timer = setTimeout(() => {
			if (this.active === active) this.expirePartial()
		}, left)
	}

	private expirePartial() {
		const { pointer, active } = this
		if (!pointer && !active) return
		if (!this.options.interrupted || this.options.questionPending?.())
			return this.fail('interrupted')
		if (pointer) {
			this.seen.set(pointer.moveId, 'droppedTask')
			if (pointer.clickId) this.seen.set(pointer.clickId, 'droppedTask')
		}
		this.dropPointer('stale_context')
		if (active)
			this.retirePartial(
				active.id,
				active.type,
				active.text,
				!!active.typing,
				active.interrupted === true,
				active.oversized === true,
				active.byPerson === true,
			)
		// A delayed click or name may not have an ID yet. Keep it attached to
		// the expired picture instead of interpreting it as a new utterance.
		const capture =
			pointer?.pair?.captureNtp ?? pointer?.move?.input_video_capture_ntp_ms ?? active?.captureNtp
		if (typeof capture === 'number' && Number.isSafeInteger(capture) && capture > 0)
			this.expiredCaptures.add(capture)
		this.expiredTurn = Math.max(this.expiredTurn, pointer?.turn ?? 0, active?.turn ?? 0)
		this.clearActive()
		this.pictureGap()
		// The original begin owns this rejection. A late ready must not borrow
		// the next utterance, cancel a running task or refresh its own deadline.
		this.options.unrecognized?.(pointer ? 'voiceIntentPointerTimeout' : 'voiceIntentPartial')
	}

	private retirePartial(
		id: string,
		type: string,
		text: string,
		answeredElsewhere = false,
		interrupted = false,
		/** Its body had already grown past what this host takes, so none of it was kept. */
		oversized = false,
		byPerson = false,
	) {
		// Compare exactly the JS string's code units, even if a surrogate pair
		// straddles a packet boundary. Do not keep the old draft in the ID map.
		this.expiredPartials.push(id)
		if (this.expiredPartials.length > MAX_EXPIRED_PARTIALS) {
			// Its end has not come through many later ones: only the id is kept.
			const oldest = this.expiredPartials.shift() as string
			if (typeof this.seen.get(oldest) === 'object') this.seen.set(oldest, 'droppedTask')
		}
		this.seen.set(id, {
			type,
			// Past what is taken, it is not compared with how it ends.
			length: oversized ? MAX_BODY_LENGTH + 1 : text.length,
			fragments: createHash('sha256').update(text, 'utf16le'),
			...(answeredElsewhere ? { answeredElsewhere: true } : {}),
			...(interrupted ? { interrupted: true } : {}),
			...(byPerson ? { byPerson: true } : {}),
		})
	}

	private showPreview(active: ActiveCommand) {
		const preview = active.preview
		if (!preview || active.discard) return
		const drawing = previewLiveLabel(preview.at, active.text, preview.style)
		if (!drawing) return
		preview.shown = true
		this.options.preview?.(active.id, { drawing, picture: preview.picture })
	}

	private showInk(active: ActiveCommand) {
		const ink = active.ink
		if (!ink || active.discard) return
		// The commands before it in this packet are handed over only after it was read: a stroke goes on
		// from where they leave the tool, so it waits for them.
		if (this.reading?.natives.length) return
		const { command, points, text, picture } = ink
		const words = `${typeof command.text === 'string' ? command.text : ''}${text}`
		ink.shown = true
		this.options.inkPreview?.(active.id, {
			command: {
				...command,
				type: 'computer.ink',
				points,
				...(words ? { text: words } : {}),
			},
			picture,
		})
	}

	/** One piece of ink still arriving: more points, or more words. Anything else, or more than one
	 * command holds, stops the drawing of it as it arrives; the finished command is read on its own. */
	private moreInk(active: ActiveCommand, update: Record<string, unknown>) {
		const ink = active.ink
		if (!ink || ink.ended) return
		const { field, append } = update
		if (
			field === 'points' &&
			Array.isArray(append) &&
			append.every((point) => typeof point === 'string') &&
			ink.points.length + append.length <= MAX_INK_POINTS
		)
			ink.points.push(...append)
		else if (
			field === 'text' &&
			typeof append === 'string' &&
			ink.text.length + append.length <= MAX_INK_TEXT
		)
			ink.text += append
		else {
			// What was drawn waits for the finished command: it goes if that one is refused.
			ink.ended = true
			return
		}
		this.showInk(active)
	}

	/** Stops showing the label or ink that is arriving. The command itself goes on as before. */
	endPreview() {
		this.dropPreview(this.active)
		if (this.active) {
			this.active.preview = undefined
			this.active.ink = undefined
		}
	}

	private dropPreview(active: ActiveCommand | undefined) {
		if (active?.ink?.shown) {
			active.ink.shown = false
			this.options.inkPreview?.(active.id)
		}
		if (!active?.preview?.shown) return
		active.preview.shown = false
		this.options.preview?.(active.id)
	}

	private clearActive() {
		this.dropPreview(this.active)
		clearTimeout(this.active?.timer)
		// Whatever ends a command before its own last word stops its typing. One that ended is complete.
		this.active?.typing?.drop()
		this.active = undefined
	}

	private clearPointer() {
		clearTimeout(this.pointer?.timer)
		this.pointer = undefined
	}

	private drainExpired(
		id: string,
		expired: ExpiredCommand,
		update: Record<string, unknown>,
		batch: CommandBatch,
	): ScreenProtocolIssue | 'limit' | undefined {
		// Cancelled before it was complete: nothing of it ran, and nothing more of it can.
		if (update.op === 'cancelled') {
			this.seen.set(id, 'reserved')
			return
		}
		if (this.options.questionPending?.()) return 'screenReplay'
		// Never detach a late fragment from its ID or let a neighboring command
		// appear to be a standalone request. No expired payload enters the parser.
		batch.expired++
		batch.inert = true
		if (update.op === 'delta') {
			if (
				expired.type !== COMMAND_TYPE ||
				update.field !== 'text' ||
				typeof update.append !== 'string'
			)
				return 'screenDelta'
			expired.length += update.append.length
			// Past what this host takes it is not compared any more; it does not run either way.
			if (expired.length <= MAX_BODY_LENGTH) expired.fragments.update(update.append, 'utf16le')
			return
		}
		if (update.op !== 'ready') return 'screenReplay'
		const command = update.command
		if (!record(command)) return 'screenEnvelope'
		// One that ends as another type than it began is noted, and only it is not run.
		if (command.type !== expired.type) this.diagnose('screenCommandType')
		else if (expired.type === COMMAND_TYPE) {
			if (
				typeof command.text === 'string' &&
				expired.length &&
				expired.length <= MAX_BODY_LENGTH &&
				(command.text.length !== expired.length ||
					!expired.fragments
						.digest()
						.equals(createHash('sha256').update(command.text, 'utf16le').digest()))
			)
				this.diagnose('screenMismatch')
		} else if (expired.type === INSPECT_TYPE && Object.keys(command).length !== 1)
			return 'screenEnvelope'
		this.seen.set(id, 'reserved')
		batch.completed++
		if (!expired.answeredElsewhere)
			this.skipTexts([id], expired.byPerson ? 'user_input' : 'stale_context')
	}

	private update(
		update: unknown,
		batch: CommandBatch,
		picture?: PictureContext,
		livePicture?: LiveSelectionPicture,
		/** The picture was measured and current, and only no local turn was bound to it. */
		missingTurn = false,
	): ScreenProtocolIssue | 'limit' | 'interrupted' | undefined {
		if (!record(update)) return 'screenEnvelope'
		if (
			typeof update.command_id !== 'string' ||
			!/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(update.command_id)
		)
			return 'screenCommandId'
		const id = update.command_id
		if (update.op === 'cancelled' && this.pendingPointerId(id)) {
			if (!this.options.interrupted) return 'interrupted'
			this.dropPointer('stale_context', id)
			this.discardActive()
			if (this.active) this.active.interrupted = true
			takeBack(batch, id)
			return
		}
		if (update.op === 'cancelled' && this.retireNotice(id)) {
			// Keep validating the rest of the batch, without letting a neighboring
			// task become a standalone command or ending another ID's partial.
			// In-batch cancellations also retire the renderer's click receipt.
			if (this.pointer) this.abandonHint(batch)
			batch.completed++
			return
		}
		const previous = this.seen.get(id)
		if (typeof previous === 'object') return this.drainExpired(id, previous, update, batch)
		// Swallowed whole, whatever its updates hold. The renderer answers it as invalid once complete.
		if (previous === 'unknown') {
			if (update.op === 'ready' || update.op === 'cancelled') this.seen.set(id, 'reserved')
			return
		}
		// A cancellation of a command other than the one streaming: only what still has to run stops.
		if (update.op === 'cancelled' && id !== this.active?.id) {
			if (this.cancelledOther(id)) return
			if (!this.options.interrupted) return 'interrupted'
			takeBack(batch, id)
			return
		}
		// A drag records only moves, pauses and its release. Anything else that acts ends it, unsent.
		if (this.dragging && !this.nativeUpdate(update) && !this.keepsButton(update, id))
			this.endDragging(batch)
		// A stop is heard whatever has become of its command: begun during a safety check, discarded,
		// expired or never begun. It is read before anything that could drop it, and it approves nothing.
		if (
			this.options.interrupted &&
			update.op === 'ready' &&
			record(update.command) &&
			update.command.type === COMMAND_TYPE &&
			isStop(update.command.text)
		) {
			this.notePlanned(id, update.input_video_capture_ntp_ms)
			if (this.active?.id === id) this.clearActive()
			this.dropPointer('user_input')
			this.seen.set(id, 'reserved')
			batch.completed++
			batch.results.push({ id, value: { kind: 'stop' } })
			return
		}
		const expiredPicture =
			typeof update.input_video_capture_ntp_ms === 'number' &&
			this.expiredCaptures.has(update.input_video_capture_ntp_ms)
		const expired =
			expiredPicture && !this.pointer && !this.reviewing && !this.options.questionPending?.()
		// Non-streamed commands can arrive in a single ready update.
		if (
			update.op === 'ready' &&
			!this.active &&
			record(update.command) &&
			update.command.type === INSPECT_TYPE
		) {
			if (Object.keys(update.command).length !== 1) return 'screenEnvelope'
			if (this.seen.has(id)) return 'screenReplay'
			this.seen.set(id, 'reserved')
			batch.completed++
			batch.atomicInspect = true
			this.displaceInspect(batch)
			batch.inspect = { id, capture: update.input_video_capture_ntp_ms }
			return
		}
		// Where native commands run, a label is written on the screen at its place. One can come whole
		// while the text of another command still streams, and leaves that command as it is.
		// One that was begun ends below, as the command it is.
		const label =
			update.op === 'ready' &&
			record(update.command) &&
			update.command.type === 'computer.label' &&
			this.active?.id !== id
		if (label && record(update.command) && this.runsNative('computer.label')) {
			if (this.seen.has(id)) return 'screenReplay'
			this.seen.set(id, 'reserved')
			this.queueNative(id, update.command, batch, update)
			return
		}
		// Elsewhere a display label can arrive atomically, with no begin/delta sequence.
		// It is untrusted *display text* only. Ignore remote positioning and style.
		// In particular, a label containing an intent must never submit a task.
		if (label && record(update.command)) {
			if (this.active && !this.options.interrupted) return 'screenLabelOverlap'
			if (this.seen.has(id)) return 'screenReplay'
			// Words held for a check are not dropped for a label it keeps from showing.
			if (this.reviewing && this.active?.held) {
				this.seen.set(id, 'reserved')
				batch.completed++
				this.skipTexts([id], 'execution_failed')
				return
			}
			batch.label = true
			const { text, at } = update.command
			if (
				typeof text !== 'string' ||
				!Array.isArray(at) ||
				at.length !== 2 ||
				!at.every((n) => Number.isFinite(n) && Math.abs(n) <= 32768)
			)
				return 'screenEnvelope'
			this.seen.set(id, 'reserved')
			batch.completed++
			batch.began = true
			if (this.active) {
				// A display label is not part of the streamed text command.
				// Consume both without publishing either, even if the text ends later.
				this.discardActive()
				batch.recovered ??= 'screenDroppedLabel'
				batch.inert = true
				batch.unrecognized ??= 'voiceIntentBatch'
				this.skipTexts([id], 'execution_failed')
				return
			}
			if (this.reviewing) {
				this.skipTexts([id], 'execution_failed')
				return
			}
			const reply = parseVoiceIntent(JSON.stringify({ kind: 'reply', text }))
			if (reply?.kind === 'reply' && !/^[\[{]/u.test(reply.text))
				batch.results.push({ id, value: reply })
			else {
				batch.unrecognized ??= 'voiceIntentReply'
				this.skipTexts([id], 'execution_failed')
			}
			return
		}
		if (update.op === 'begin') {
			if (this.seen.has(id)) return 'screenReplay'
			if (this.active) {
				// After an interruption the service can begin the next command
				// instead of finishing the abandoned one. Only a read-only
				// answer may survive this overlap, even across batch boundaries.
				if (!this.active.interrupted) return 'screenBeginOverlap'
				this.seen.set(this.active.id, 'droppedTask')
				this.clearActive()
				batch.completed++
				batch.recovered ??= 'screenDroppedInterrupted'
			}
			const type = update.command_type
			if (
				typeof type !== 'string' ||
				(type !== COMMAND_TYPE &&
					type !== INSPECT_TYPE &&
					!inertTypes.has(type) &&
					!NATIVE_SCREEN_COMMANDS.has(type))
			) {
				this.options.unknownCommand?.(unknownCommandName(type))
				if (typeof type !== 'string' || !droppableScreenCommand(type)) return 'screenCommandType'
				// A command this host does not know is consumed to its end and answered as invalid. It
				// changes no turn, picture or neighbouring command.
				this.seen.set(id, 'unknown')
				return
			}
			const native = this.runsNative(type)
			if (expired && type === COMMAND_TYPE) {
				this.retirePartial(id, type, '')
				batch.expired++
				batch.inert = true
				return
			}
			this.seen.set(id, 'reserved')
			// Whatever picture comes before it ends, it was begun on none.
			if (this.blind) this.blindBegun.add(id)
			// The picture the command was planned on: what comes later may not say it again.
			this.notePlanned(id, update.input_video_capture_ntp_ms)
			if (this.pointer?.pair && this.pointer.pair.captureNtp !== update.input_video_capture_ntp_ms)
				this.pointer.rejection ??= 'voiceIntentPoint'
			this.active = {
				id,
				type,
				turn: picture?.turn ?? livePicture?.speaking,
				selectionSize: picture?.size ?? livePicture,
				beganLive: !picture && !!livePicture,
				captureNtp: update.input_video_capture_ntp_ms,
				text: '',
				// An inspect begun alongside another command cannot become
				// standalone by finishing in a later packet.
				discard:
					this.reviewing ||
					(!!batch.recovered && type !== COMMAND_TYPE) ||
					(type === INSPECT_TYPE && batch.completed > 0),
				beganAfterResult: batch.completed > 0,
				run: batch.run,
				...(native ? { native } : {}),
			}
			// A label says where it goes when it begins. Its words show from there, on its own picture.
			const capture = update.input_video_capture_ntp_ms
			if (
				native &&
				type === 'computer.label' &&
				record(update.preview) &&
				this.measured &&
				(capture === undefined || sentScreenCapture(capture, this.nativeFloor) !== undefined)
			)
				this.active.preview = {
					at: update.preview.at,
					style: update.preview.style,
					picture: this.measured,
					shown: false,
				}
			// Ink says its tool when it begins, so that its strokes are drawn as their points come.
			if (
				native &&
				type === 'computer.ink' &&
				record(update.preview) &&
				this.measured &&
				(capture === undefined || sentScreenCapture(capture, this.nativeFloor) !== undefined)
			) {
				this.active.ink = {
					command: update.preview,
					points: Array.isArray(update.preview.points) ? [...update.preview.points] : [],
					text: '',
					picture: this.measured,
					shown: false,
				}
				this.showInk(this.active)
			}
			if (type !== INSPECT_TYPE && !native) {
				batch.began = true
				if (type !== COMMAND_TYPE) batch.inert = true
			}
			return
		}
		if (update.op !== 'delta' && update.op !== 'ready' && update.op !== 'cancelled')
			return 'screenOperation'
		const active = this.active
		if (!active) {
			if (this.seen.has(id)) return 'screenReplay'
			const command = update.command
			if (
				!this.options.interrupted ||
				update.op !== 'ready' ||
				!record(command) ||
				typeof command.type !== 'string'
			)
				return 'screenMissingBegin'
			// A keyboard, wheel or timing command can arrive whole, with no begin.
			if (this.runsNative(command.type)) {
				if ('append' in update || 'field' in update || 'command_type' in update)
					return 'screenEnvelope'
				this.seen.set(id, 'reserved')
				this.queueNative(id, command, batch, update)
				return
			}
			// So can a text command whose body is itself something to do: words to type, or a native
			// command. It runs as that command would have on its own. Any other body still needs a begin.
			const body =
				command.type === COMMAND_TYPE ? this.wrapped(command.text, command.confirm) : undefined
			if (body && this.runsNative(body.command.type)) {
				if ('append' in update || 'field' in update || 'command_type' in update)
					return 'screenEnvelope'
				this.seen.set(id, 'reserved')
				// What one with a begin may not carry is not typed without one either, and keys or a place
				// beside the words are not dropped unsaid: without its Shift a line break sends a message.
				const tooLong = overLimit(command.text as string, !!this.options.clicks)
				if (tooLong) this.diagnose('screenTextTooLong')
				if (tooLong || aimsInput(command)) this.failText(id, undefined, batch)
				else this.queueWrapped(id, body, batch, update)
				return
			}
			const unfamiliar = command.type !== COMMAND_TYPE && !inertTypes.has(command.type)
			if (unfamiliar && !canDropUnknownReady(command.type)) {
				this.options.unknownCommand?.(unknownCommandName(command.type))
				return 'screenMissingBegin'
			}
			if (
				unfamiliar &&
				('append' in update ||
					'field' in update ||
					'command_type' in update ||
					('input_video_capture_ntp_ms' in update &&
						!Number.isSafeInteger(update.input_video_capture_ntp_ms)))
			)
				return 'screenEnvelope'
			// A late click can follow a discarded move. Atomic text also has
			// no trusted begin. Neither can authorize anything, even if its
			// payload looks exactly like a supported action.
			if (unfamiliar) this.options.unknownCommand?.(unknownCommandName(command.type))
			this.seen.set(id, 'droppedTask')
			const captured = sentScreenCapture(update.input_video_capture_ntp_ms, this.pictureFloor)
			if (captured !== undefined) this.pictureFloor = captured
			batch.completed++
			batch.inert = true
			// One the host never runs is answered by the renderer, as invalid. A known one that cannot
			// run now, as during a safety check, is answered here.
			if (!unfamiliar || NATIVE_SCREEN_COMMANDS.has(command.type))
				this.skipTexts(
					[id],
					expired
						? 'stale_context'
						: TASK_SCREEN_COMMANDS.has(command.type)
							? 'invalid_command'
							: unrun(command.type, 'execution_failed'),
				)
			if (command.type === COMMAND_TYPE && !isAnswer(command.text))
				holdBack(batch, id, expired ? 'stale_context' : 'execution_failed')
			if (expired) {
				batch.expired++
				return
			}
			batch.began = true
			batch.recovered ??= unfamiliar ? 'screenDroppedUnknownReady' : 'screenDroppedReady'
			// While a check is open the bar says so, and nothing is asked of the person.
			if (!this.reviewing) batch.unrecognized ??= 'voiceIntentCommand'
			return
		}
		if (active.id !== id) return 'screenCommandId'
		// What comes after it in this packet depends on what it was begun after.
		batch.run = active.run
		// A later update can be the first to say which picture the command was planned on, also one whose
		// words are already being typed.
		if (update.op !== 'cancelled') this.notePlanned(id, update.input_video_capture_ntp_ms)
		if (update.op === 'cancelled') {
			if (!this.options.interrupted) return 'interrupted'
			this.clearActive()
			this.dropPointer('stale_context', id)
			takeBack(batch, id)
			return
		}
		if (update.op === 'delta') {
			if (active.type === 'computer.ink') {
				this.moreInk(active, update)
				return
			}
			// Besides ink only a text command and a label stream words here. What another command streams
			// is not read: it runs, or not, whole from its ready update.
			if (active.type !== COMMAND_TYPE && active.type !== 'computer.label') return
			if (update.field !== 'text' || typeof update.append !== 'string') return 'screenDelta'
			// An empty piece adds nothing.
			if (!update.append || active.oversized) return
			const text = active.text + update.append
			// A carriage return at the end is half of a line break, raw or as an object escapes it: the next
			// piece says what it is.
			if (overLimit(text.replace(/(?:\r|\\r)$/u, ''), !!this.options.clicks)) {
				this.diagnose('screenTextTooLong')
				active.oversized = true
				active.text = ''
				active.typing?.drop(TOO_LONG)
				this.dropPreview(active)
				return
			}
			active.text = text
			this.showPreview(active)
			this.streamTyping(active, batch)
			return
		}
		if (!record(update.command)) return 'screenEnvelope'
		// A command that ends as another type than it began fails alone, as one that is too long does.
		const other = update.command.type !== active.type
		const body = !other && active.type === COMMAND_TYPE ? update.command.text : undefined
		const tooLong = typeof body === 'string' && overLimit(body, !!this.options.clicks)
		if (other || tooLong || active.oversized) {
			if (other) this.diagnose('screenCommandType')
			if (tooLong && !active.oversized) this.diagnose('screenTextTooLong')
			active.typing?.drop(other ? DAMAGED : TOO_LONG)
			this.clearActive()
			batch.completed++
			// Only this command fails. Words already on their way to the keyboard are answered by
			// whoever types them.
			if (!active.typing) {
				this.takeHint(id)
				this.failText(id, cutOff(active), batch)
			}
			return
		}
		if (active.typing && !active.discard && active.text === update.command.text) {
			// Its words are already on their way to the keyboard, so whoever types them answers it.
			// The same rules as for a complete command decide, on the whole envelope.
			const words = plainWords(active.text)
			const command = words === undefined ? nativeInText(active.text) : undefined
			const text = words ?? command?.text
			// Typing takes no question, as a whole command does not: what is held back stays untyped,
			// a line break at its end with it.
			if ((update.command.confirm ?? command?.confirm) === true) active.typing.drop(UNASKABLE)
			else if (typeof text === 'string') active.typing.complete(text)
			else {
				this.diagnose(`screenTextForm.${textForm(active.text)}`)
				active.typing.drop(typedText(active.text) === undefined ? DAMAGED : MISAIMED)
			}
			this.clearActive()
			if (words === undefined) this.diagnose('screenNativeInText')
			return
		}
		// Only words are held: what ends as anything else is refused, also after the check.
		if (active.held && this.wrapped(update.command.text)?.command.type !== 'computer.type')
			active.discard = true
		// Any other end of words that are on their way, as one that differs from them, fails them.
		if (!active.discard) active.typing?.drop(DAMAGED)
		const runs = !!active.native && !active.discard && this.runsNative(active.type)
		// A label or ink that now runs takes over its preview instead of losing it first.
		if (runs && active.preview) active.preview.shown = false
		if (runs && active.ink) active.ink.shown = false
		const placedOn = active.preview?.picture ?? active.ink?.picture
		this.clearActive()
		if (runs) {
			this.queueNative(id, update.command, batch, update, placedOn)
			return
		}
		if (this.runsWrapped(active, update.command, batch, update)) return
		batch.completed++
		if (active.type === INSPECT_TYPE) {
			if (Object.keys(update.command).length !== 1) return 'screenEnvelope'
			const capture = update.input_video_capture_ntp_ms
			const same = active.captureNtp === undefined || active.captureNtp === capture
			this.displaceInspect(batch)
			batch.inspect = { id, capture: !active.discard && same ? capture : undefined }
			return
		}
		if (active.type !== COMMAND_TYPE) {
			batch.inert = true
			if (!active.discard) batch.unrecognized ??= 'voiceIntentCommand'
			this.skipTexts(
				[id],
				cutOff(active) ??
					(TASK_SCREEN_COMMANDS.has(active.type)
						? 'invalid_command'
						: unrun(active.type, 'execution_failed')),
			)
			return
		}
		const hint = this.takeHint(id)
		// No words, or none that can be read, fail this command alone. Words already on their way to the
		// keyboard are answered by whoever types them.
		if (typeof update.command.text !== 'string' || !update.command.text) {
			this.diagnose('screenTextForm.empty')
			if (!active.typing) this.failText(id, cutOff(active), batch)
			return
		}
		// The command ended with other words than it streamed: it fails, and the
		// session goes on.
		if (active.text && active.text !== update.command.text) {
			this.diagnose('screenMismatch')
			if (!active.typing) this.failText(id, cutOff(active), batch)
			return
		}
		if (active.discard) {
			// Words already on their way to the keyboard are answered by whoever types them.
			if (!active.typing) {
				const answer = cutOff(active) ?? 'execution_failed'
				this.skipTexts([id], answer)
				if (!isAnswer(update.command.text)) holdBack(batch, id, answer, !!cutOff(active))
			}
			return
		}
		batch.texts.push(id)
		// An unscoped begin can acquire a capture timestamp only at ready.
		// Do not let a stale frame authorize a task through that path.
		if (expiredPicture) {
			batch.expired++
			batch.inert = true
			if (!isAnswer(update.command.text)) holdBack(batch, id, 'stale_context')
			return
		}
		if (
			hint &&
			(!hint.pair ||
				hint.pair.captureNtp !== active.captureNtp ||
				Object.keys(update.command).length !== 2)
		) {
			const cause = hint.rejection ?? 'voiceIntentPoint'
			refuseText(batch, id, cause)
			batch.unrecognized ??= cause
			return
		}
		const read = hint
			? namedPointer(update.command.text, hint)
			: parseLiveIntent(update.command.text)
		// A mark on the envelope is one on what it says to do.
		const result =
			update.command.confirm === true && (read?.kind === 'task' || read?.kind === 'correct')
				? { ...read, confirm: true as const }
				: read
		if (!result) {
			const cause = hint ? 'voiceIntentLabel' : rejectedLiveIntent(update.command.text)
			this.diagnose(`screenTextForm.${textForm(update.command.text)}`)
			// What could not be read may have been typing. Only an answer to the person surely was not.
			if (
				textSkip(cause) === 'invalid_command' &&
				cause !== 'voiceIntentAnswer' &&
				this.failInPlace(id, batch)
			)
				batch.texts.pop()
			else refuseText(batch, id, cause)
			batch.unrecognized ??= cause
			return
		}
		// A click by name from the picture a click has just been sent from would press the same control
		// twice. The model looks at the next picture first.
		if (
			this.clickCapture !== undefined &&
			active.captureNtp === this.clickCapture &&
			selectsByName(update.command.text)
		) {
			refuseText(batch, id, 'voiceIntentFrame')
			batch.unrecognized ??= 'voiceIntentFrame'
			return
		}
		if (
			this.expiredTurn &&
			result.kind !== 'reply' &&
			result.kind !== 'clarify' &&
			result.kind !== 'stop' &&
			((active.turn && active.turn <= this.expiredTurn) ||
				(picture?.turn && picture.turn <= this.expiredTurn) ||
				(livePicture && livePicture.speaking <= this.expiredTurn))
		) {
			this.diagnose('screenFrameTurn')
			this.diagnose(intentWord(result))
			refuseText(batch, id, 'voiceIntentFrame')
			batch.unrecognized ??= 'voiceIntentFrame'
			return
		}
		// A route that overlaps speech needs the same measured frame even
		// when the microphone becomes quiet just before ready arrives.
		const namedRoute =
			(!!livePicture || active.beganLive) &&
			result.kind === 'task' &&
			!result.at &&
			isNamedNavigation(result.task)
		const draft = result.kind === 'draft' || result.kind === 'clearDraft'
		// An unstamped, display-only pointer is compatible with older peers
		// only until there is a frame boundary. Never point into a retired UI.
		const boundPoint =
			result.kind === 'point' &&
			(this.pictureFloor > 0 ||
				active.captureNtp !== undefined ||
				update.input_video_capture_ntp_ms !== undefined)
		if (
			(result.kind === 'task' && result.at) ||
			namedRoute ||
			boundPoint ||
			draft ||
			(result.kind === 'mark' && result.mark !== 'clear')
		) {
			const begin = active.captureNtp
			const ready = update.input_video_capture_ntp_ms
			const capturedAt = selectionCapture(begin, ready, this.pictureFloor)
			if (capturedAt === undefined) {
				if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(ready))
					this.diagnose('screenFrameMissing')
				else if (begin !== ready) this.diagnose('screenFrameMismatch')
				else if (recentScreenCapture(ready, 0) !== undefined) this.diagnose('screenFrameRetired')
				else this.diagnose('screenFrameStale')
				this.diagnose(intentWord(result, namedRoute))
				refuseText(batch, id, 'voiceIntentFrame')
				batch.unrecognized ??= 'voiceIntentFrame'
				return
			}
			// A recovered display can supply a new picture while speech is
			// ending. This verifies geometry only. ScreenVoice separately checks
			// the audio tail, display revision and permission at handoff.
			const sameLivePicture =
				!hint &&
				livePicture &&
				(isSingleNamedSelection(result) ||
					namedRoute ||
					(result.kind === 'draft' && livePicture.waitForDraft === true)) &&
				active.turn === livePicture.speaking &&
				active.selectionSize?.width === livePicture.width &&
				active.selectionSize.height === livePicture.height
			const lostRoute =
				namedRoute &&
				active.beganLive &&
				!livePicture &&
				(!picture?.turn ||
					picture.turn !== active.turn ||
					picture.size.width !== active.selectionSize?.width ||
					picture.size.height !== active.selectionSize.height)
			if (lostRoute || ((this.requireLocalPicture || draft) && !picture && !sameLivePicture)) {
				// The capture itself was current. A live picture that is not the one the command began on
				// is still about the picture. A missing local turn is not: the command is answered as one
				// that could not run, and the person is asked to repeat it.
				const noTurn = missingTurn && !lostRoute && !livePicture
				this.diagnose(
					lostRoute || livePicture
						? 'screenFrameLiveMismatch'
						: noTurn
							? 'screenFrameNoTurn'
							: this.requireLocalPicture
								? 'screenFrameAfterGap'
								: 'screenFrameNoSize',
				)
				this.diagnose(intentWord(result, namedRoute))
				const cause = noTurn ? 'voiceIntentTurn' : 'voiceIntentFrame'
				refuseText(batch, id, cause)
				batch.unrecognized ??= cause
				return
			}
			// Claim this frame before publishing. Another ID must not reuse it.
			this.pictureFloor = capturedAt
			if (result.kind === 'task' || draft) result.capturedAt = capturedAt
		}
		// A stop counts after any other result: it is heard apart from the rest of its packet.
		if (
			result.kind !== 'reply' &&
			result.kind !== 'clarify' &&
			result.kind !== 'stop' &&
			active.beganAfterResult
		) {
			refuseText(batch, id, 'voiceIntentBatch')
			batch.unrecognized ??= 'voiceIntentBatch'
		} else batch.results.push({ id, value: result, clickId: hint?.clickId })
	}

	/** How a close is read: expired, closed by the server or by us is the ordinary end. Any other
	 * reason, or none, means the two sides no longer agree on the session. */
	private sessionClosed(reason: unknown) {
		this.noteClose(reason)
		if (reason === 'expired' || reason === 'server_closed' || reason === 'client_closed')
			return this.fail('ended')
		this.end('protocol')
	}

	private noteClose(reason: unknown) {
		this.outcome = reason === 'expired' || reason === 'server_closed' ? 'again' : 'never'
	}

	/** Content-free words for one error: its code and type as plain code words, and what the peer knew
	 * of the input it names. Never the message or the id. */
	private diagnoseError(event: Record<string, unknown>) {
		const error = record(event.error) ? event.error : undefined
		this.diagnose(`errorCode.${serverCodeWord(error?.code)}`)
		this.diagnose(`errorType.${serverCodeWord(error?.type)}`)
		if (typeof error?.client_event_id !== 'string' || !error.client_event_id) return
		this.diagnose('errorHasClientEventId')
		const input = screenErrorInput(event)
		if (!input) return
		this.diagnose(`errorFor.${input.kind}`)
		if (input.kind === 'none') return
		this.diagnose(input.pending ? 'errorPending' : 'errorAccepted')
		if (input.age) this.diagnose(`errorAge.${input.age}`)
	}

	/**
	 * Decides on an `error` in a fixed order. It ends the session only for a
	 * malformed error, an input too large that is not the open question, a rate limit, a code the
	 * session cannot go on from, or an error about an input of ours the service had not accepted yet.
	 * Anything else was noted and the session goes on: no command, picture or turn changes, and
	 * nothing is sent again or answered again.
	 */
	private serverError(event: Record<string, unknown>) {
		const error = event.error
		if (!record(error) || typeof error.code !== 'string' || typeof error.message !== 'string')
			return this.end('protocol')
		const { code, type } = error
		const named =
			typeof error.client_event_id === 'string' && error.client_event_id
				? error.client_event_id
				: undefined
		if (code === 'input_too_large') {
			if (named && this.options.questionTooLarge?.(named)) return
			return this.end('protocol')
		}
		if (code === 'rate_limit_exceeded') return this.fail('limit', refusalReset(error))
		// The service is busy for a moment: reading goes on.
		if (
			type === 'service_unavailable_error' &&
			(code === 'internal_error' || code === 'model_busy')
		)
			return
		// The peer's own note says whether the input it names was still waiting for the service.
		const pending = !!named && screenErrorInput(event)?.pending === true
		if (FATAL_ERRORS.has(code) || pending) {
			this.diagnose('screenEndService')
			return this.fail('service')
		}
	}

	/** The history the session was offered is not one it can go on with. */
	private historyLost(how: HistoryFailure) {
		this.history = how
		this.diagnose('screenEndService')
		return this.fail('service')
	}

	/** True when the update was of a task command, which is answered here and changes nothing else: no
	 * turn, picture or neighbouring command. */
	private taskUpdate(update: unknown): boolean {
		if (!this.options.task || !record(update)) return false
		const { command_id: id, op, command, command_type: type } = update
		if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(id)) return false
		const state = this.seen.get(id)
		const named = record(command) && typeof command.type === 'string' ? command.type : undefined
		if (state === undefined) {
			if (op === 'begin' && typeof type === 'string' && TASK_SCREEN_COMMANDS.has(type)) {
				this.seen.set(id, 'task')
				return true
			}
			if (op !== 'ready' || !named || !TASK_SCREEN_COMMANDS.has(named)) return false
		} else if (state !== 'task' || id === this.active?.id) return false
		if (op === 'ready') {
			this.seen.set(id, 'reserved')
			this.options.task(id, record(command) ? command.task_id : undefined, named ?? '')
		} else if (op === 'cancelled') this.seen.set(id, 'reserved')
		return true
	}

	/** The session never became ready. Where the service waited for an answer about the history, the
	 * next one goes without it. */
	stalled() {
		if (this.askedMemory && this.phase === 'opening') this.history = 'unsupported'
	}

	private noteUnknownEvent(type: string) {
		// A name with a number in it can be a new one each time, and the number can say anything.
		const plain = /[0-9]/u.test(type) ? 'other' : serverCodeWord(type)
		const word = this.noted.size < MOST_NOTED_EVENTS ? plain : 'other'
		if (this.noted.has(word)) return
		this.noted.add(word)
		this.diagnose(`eventType.${word}`)
	}

	/** A text command that could not be run as sent. */
	private failText(id: string, cut: TextSkip | undefined, batch: CommandBatch) {
		if (!cut && this.failInPlace(id, batch)) return
		const answer = cut ?? 'invalid_command'
		this.skipTexts([id], answer)
		holdBack(batch, id, answer, !!cut)
	}

	/** Where native commands run, a text command that cannot be read takes its turn among them and
	 * fails there, as any of them does: what was sent after it was planned on it having run, so Return
	 * after words that were never typed is not pressed. A release still runs. */
	private failInPlace(id: string, batch: CommandBatch): boolean {
		if (!this.options.native || !this.options.interrupted || this.reviewing) return false
		batch.natives.push({ id, command: { type: COMMAND_TYPE } })
		return true
	}

	/** Nothing of these ran. Each is answered once, like any command the session skips. */
	private skipTexts(ids: readonly string[], answer: TextSkip = 'stale_context') {
		if (!ids.length || !this.options.interrupted || !this.isReady()) return
		try {
			this.options.skipped?.(ids, answer)
		} catch {
			// An answer that cannot be sent never blocks the session.
		}
	}

	private diagnose(code: ScreenProtocolIssue) {
		try {
			this.options.issue?.(code)
		} catch {
			// A diagnostic failure cannot prevent the host from releasing media.
		}
	}

	private protocol(code: ScreenProtocolIssue) {
		this.close()
		this.diagnose(code)
		this.options.failed('protocol')
	}

	private fail(reason: Exclude<ScreenVoiceFailure, 'protocol'>, resetsAt?: number) {
		this.close()
		if (resetsAt === undefined) this.options.failed(reason)
		else this.options.failed(reason, resetsAt)
	}

	/** Ends the session for a reason already noted, with no further code. */
	private end(reason: ScreenVoiceFailure) {
		this.close()
		this.options.failed(reason)
	}

	/** Only one detail request can be looked at: an earlier one of the same packet is answered now. */
	private displaceInspect(batch: CommandBatch) {
		if (batch.inspect) this.skipTexts([batch.inspect.id], 'execution_failed')
	}

	/** Stop displaying the active command while still consuming its remaining wire updates. `answer`: what
	 * a pointer still waiting for it is told, which names the person only where they stopped it. */
	discardActive(answer: TextSkip = 'stale_context'): void {
		this.dropPointer(answer)
		if (this.active) {
			this.active.discard = true
			this.active.typing?.drop()
			this.dropPreview(this.active)
		}
	}

	close(): void {
		this.phase = 'closed'
		this.dragging = 0
		clearTimeout(this.review?.timer)
		this.review = undefined
		this.clearPointer()
		this.clearActive()
		this.seen.clear()
		this.blindBegun.clear()
		this.doubted.clear()
		this.expiredCaptures.clear()
		this.expiredPartials.length = 0
	}
}
