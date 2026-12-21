import { type Hash, createHash } from 'node:crypto'
import type { ScreenInspection } from '../shared/control-bar-voice.js'
import {
	INERT_SCREEN_COMMANDS,
	NATIVE_SCREEN_COMMANDS,
	SCREEN_INSPECT_COMMAND,
	SCREEN_TEXT_COMMAND,
	droppableScreenCommand,
} from '../shared/screen-command-types.js'
import {
	type LivePictureSize,
	liveDragPoint,
	liveMovePoint,
	livePointerPair,
} from './live-pointer-pair.js'
import { type DisplayPoint, recentScreenCapture, selectionCapture } from './live-screen-point.js'
import { isNamedNavigation } from './live-screen-session.js'
import {
	type LiveIntent,
	parseLiveIntent,
	parseVoiceIntent,
	rejectedLiveIntent,
} from './voice-intent.js'

const MAX_EVENT_LENGTH = 65_536
const MAX_UPDATES = 64
const MAX_TEXT_LENGTH = 4096
const MAX_COMMANDS = 1024
const PARTIAL_TIMEOUT_MS = 15_000
/** How long a move and click wait for a name to begin before they run. */
const NATIVE_CLICK_GRACE_MS = 150
const COMMAND_TYPE = SCREEN_TEXT_COMMAND
const INSPECT_TYPE = SCREEN_INSPECT_COMMAND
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

/** Closed diagnostic codes only. Never send event fields or payloads to diagnostics. */
export type ScreenProtocolIssue =
	| 'screenEnvelope'
	| 'screenSequence'
	| 'screenReplay'
	| 'screenCommandType'
	| 'screenCommandId'
	| 'screenPointerClick'
	| 'screenPointerName'
	| 'screenLabelOverlap'
	| 'screenBeginOverlap'
	| 'screenMissingBegin'
	| 'screenDroppedPointer'
	| 'screenDroppedLabel'
	| 'screenDroppedReady'
	| 'screenDroppedUnknownReady'
	| 'screenDroppedInspect'
	| 'screenDroppedInterrupted'
	| 'screenFrameMissing'
	| 'screenFrameMismatch'
	| 'screenFrameRetired'
	| 'screenFrameStale'
	| 'screenFrameLocal'
	| 'screenFrameTurn'
	| 'screenOperation'
	| 'screenDelta'
	| 'screenMismatch'

const transportEnded = new Set([
	'error',
	'hangup',
	'session.closed',
	'session.error',
	'session.cancelled',
	'session.hangup',
	'computer.error',
	'computer.hangup',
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
}

/** How a safety check can end without allowing the action. `expired` is a check that never finished. */
export type UnknownCommandName =
	| 'voiceUnknownTaskFinish'
	| 'voiceUnknownTaskDismiss'
	| 'voiceUnknownStop'
	| 'voiceUnknownConfirm'
	| 'voiceUnknownOther'

/** Never the type itself: a name from a closed list, so nothing the service sends is kept. */
export function unknownCommandName(type: unknown): UnknownCommandName {
	if (type === 'computer.task.finish') return 'voiceUnknownTaskFinish'
	if (type === 'computer.task.dismiss') return 'voiceUnknownTaskDismiss'
	if (type === 'computer.stop') return 'voiceUnknownStop'
	if (typeof type === 'string' && type.startsWith('computer.confirm')) return 'voiceUnknownConfirm'
	return 'voiceUnknownOther'
}

export type SafetyEnd = 'blocked' | 'cancelled' | 'unavailable' | 'expired'
const SAFETY_ENDS: ReadonlySet<unknown> = new Set(['blocked', 'cancelled', 'unavailable'])

interface ScreenVoiceEventsOptions {
	readonly id: string
	/** Present only where native commands run. Each one must get a result. */
	readonly native?: (commands: readonly NativeReady[]) => void
	/** With Full access, a left click after a move runs where the pointer is runs one,
	 * instead of waiting for a name. */
	readonly clicks?: boolean
	readonly result: (value: LiveIntent, clickId?: string) => void
	/** Names the command whose intent `result` publishes next. */
	readonly publishing?: (commandId: string) => void
	/** Complete text commands of the session that were dropped before anything ran, so each can be answered. */
	readonly skipped?: (commandIds: readonly string[]) => void
	readonly interrupted?: () => void
	readonly questionPending?: () => boolean
	readonly failed: (reason: ScreenVoiceFailure) => void
	readonly issue?: (code: ScreenProtocolIssue) => void
	readonly unrecognized?: (cause: ScreenIntentIssue) => void
	/** A command type outside the ones this client knows ended the session; only its name from a
	 * closed list is counted, to learn which of the live service's other commands the service sends. */
	readonly unknownCommand?: (name: UnknownCommandName) => void
	readonly invalidate?: () => void
	/** A safety check ended without allowing the action: nothing of it ran, and the session goes on. */
	readonly reviewEnded?: (outcome: SafetyEnd) => void
	readonly connected?: () => void
	readonly accepted?: (id: string) => void
	readonly inspect?: (request: ScreenInspection) => void
	/** Something other than a move, a pause or the release came while this drag recorded, after the
	 * native commands of the same packet were handed over. The drag is never sent. */
	readonly dragEnded?: (drag: number) => void
}

interface ActiveCommand {
	readonly turn?: number
	readonly selectionSize?: LivePictureSize
	readonly beganLive: boolean
	readonly captureNtp: unknown
	readonly id: string
	readonly type: string
	readonly beganAfterResult: boolean
	readonly native?: boolean
	text: string
	discard: boolean
	interrupted?: boolean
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

interface PointerHint {
	readonly moveId: string
	readonly turn?: number
	clickId?: string
	readonly deadline: number
	context: PictureContext | undefined
	rejection?: 'voiceIntentPoint' | 'voiceIntentPointTurn'
	move?: Record<string, unknown>
	pair?: ReturnType<typeof livePointerPair>
	timer: ReturnType<typeof setTimeout>
	/** With Full access, a move that nothing followed yet: it is placed and answered when this ends. */
	hover?: ReturnType<typeof setTimeout>
	/** With Full access, the click that runs where the pointer is unless a name begins at once. */
	native?: {
		command: Record<string, unknown>
		pointer?: DisplayPoint
		/** The move's own answer, which goes just before the click's. */
		move?: NativeReady
		timer: ReturnType<typeof setTimeout>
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

interface CommandBatch {
	inspect?: { id: string; capture: unknown }
	atomicInspect: boolean
	began: boolean
	label: boolean
	completed: number
	inert: boolean
	recovered?: Extract<ScreenProtocolIssue, `screenDropped${string}`>
	unrecognized?: ScreenIntentIssue
	cancelled?: boolean
	expired: number
	results: { id: string; value: LiveIntent; clickId?: string }[]
	natives: NativeReady[]
	/** Every complete text command of this packet. None runs unless the packet is published. */
	texts: string[]
	/** A drag this packet ended without its release. */
	dragEnded?: number
}

// Keep enough framing to drain late fragments without retaining any text.
interface ExpiredCommand {
	readonly type: string
	readonly fragments: Hash
	length: number
}

/** Admit only complete, sequential intent commands from the negotiated screen-and-mic session. */
export class ScreenVoiceEvents {
	private phase: 'opening' | 'ready' | 'closed' = 'opening'
	private nextBatch = 1
	private readonly seen = new Map<
		string,
		'reserved' | 'publishedAnswer' | 'droppedTask' | ExpiredCommand
	>()
	private active?: ActiveCommand
	private pointer?: PointerHint
	private nativePointer?: DisplayPoint
	/** The drag recording from its computer.drag to its release, 0 when none is. While one records,
	 * every move is a point of its path, wherever it comes in a packet. */
	private dragging = 0
	private drags = 0
	private pictureFloor = 0
	private expiredTurn = 0
	private readonly expiredCaptures = new Set<number>()
	private requireLocalPicture = false
	private inspectAvailable = false
	private review?: { deadline: number; timer: ReturnType<typeof setTimeout> }

	private get reviewing() {
		return !!this.review
	}

	private clearReview() {
		clearTimeout(this.review?.timer)
		this.review = undefined
	}

	/** As in the live session, a check that does not allow the action drops it and the session goes on. Nothing
	 * streamed during the check runs, and nothing is approved by the check ending this way. */
	private endReview(outcome: SafetyEnd) {
		if (!this.review) return
		this.clearReview()
		this.pictureFloor = Math.max(this.pictureFloor, Date.now())
		this.discardActive()
		this.options.reviewEnded?.(outcome)
	}

	constructor(private readonly options: ScreenVoiceEventsOptions) {}

	/** Native commands run only in a continuous session that can answer them, outside a review,
	 * and never while a typed question, which is read-only, waits for its answer. */
	private runsNative(type: unknown): boolean {
		return (
			typeof type === 'string' &&
			(NATIVE_SCREEN_COMMANDS.has(type) ||
				(type === 'computer.click' && !!this.options.clicks) ||
				(type === 'computer.move' && !!this.dragging)) &&
			!!this.options.native &&
			!!this.options.interrupted &&
			!this.reviewing &&
			!this.options.questionPending?.()
		)
	}

	private nativeUpdate(update: unknown): boolean {
		return (
			record(update) &&
			((update.op === 'ready' && record(update.command) && this.runsNative(update.command.type)) ||
				(update.op === 'begin' && this.runsNative(update.command_type)))
		)
	}

	private queueNative(
		id: string,
		command: Record<string, unknown>,
		batch: CommandBatch,
		update: Record<string, unknown>,
		picture: PictureContext | undefined,
	) {
		const type = command.type
		const during = this.dragging
		if (during && type === 'computer.move') {
			// A point of the drag's path, placed on its own picture. The pointer is where the drag's
			// moves put it.
			const placed =
				picture && this.options.interrupted && !this.reviewing
					? liveDragPoint(update, picture.size, this.pictureFloor, this.nativePointer)
					: undefined
			this.nativePointer = placed?.at
			batch.natives.push({ id, command, ...(placed ? { pointer: placed.at } : {}), drag: during })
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

	/** Whatever ends a recording drag here, other than a native command, ends it in the host after
	 * the native commands handed over before it. */
	private endDragging(batch?: CommandBatch) {
		const drag = this.dragging
		if (!drag) return
		this.dragging = 0
		if (batch) batch.dragEnded = drag
		else this.options.dragEnded?.(drag)
	}

	/** After the packet's native commands, so that the host ends the drag after what came before. */
	private dragOver(batch: CommandBatch) {
		if (batch.dragEnded && this.isReady()) this.options.dragEnded?.(batch.dragEnded)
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
		this.retirePictures()
	}

	/** Capture times are NTP converted to Unix milliseconds. Keep the wire
	 * sequence intact while draining any move from before the UI changed. */
	retirePictures() {
		this.pictureFloor = Math.max(this.pictureFloor, Date.now())
		if (this.pointer) {
			this.pointer.rejection ??= 'voiceIntentPoint'
			this.pointer.context = undefined
			this.pointer.pair = undefined
			this.pointer.clickId = undefined
		}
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

	receive(
		raw: unknown,
		picture?: PictureContext,
		missingTurn = false,
		livePicture?: LiveSelectionPicture,
	) {
		if (this.phase === 'closed') return
		if (this.review && performance.now() >= this.review.deadline) this.endReview('expired')
		// An overdue ready update can reach the event loop before its timer.
		if (
			(this.pointer && performance.now() >= this.pointer.deadline) ||
			(this.active?.deadline !== undefined && performance.now() >= this.active.deadline)
		) {
			this.expirePartial()
			if (!this.isReady()) return
		}
		if (typeof raw === 'string' && raw.length > MAX_EVENT_LENGTH) return this.fail('limit')
		const event = decode(raw)
		if (!event || typeof event.type !== 'string') {
			if (this.phase === 'opening') return this.fail('handshake')
			return this.protocol('screenEnvelope')
		}
		if (transportEnded.has(event.type)) {
			// As the live session reads the reason, an expired or server-closed session is not a lost connection.
			const ordinary =
				event.type.endsWith('hangup') ||
				(event.type === 'session.closed' &&
					(event.reason === 'expired' || event.reason === 'server_closed'))
			return this.fail(ordinary ? 'ended' : 'transport')
		}

		if (this.phase === 'opening') {
			if (
				event.type !== 'session.created' ||
				!record(event.session) ||
				event.session.id !== this.options.id ||
				!this.options.id
			) {
				return this.fail('handshake')
			}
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
			if (this.reviewing || !this.options.interrupted) return this.fail('interrupted')
			// A late notice for a published answer or a proven dropped task cannot
			// revoke a new utterance. Consume it once; ordinary tasks stay reserved.
			if (event.type === 'computer.command.cancelled' && this.retireNotice(event.command_id))
				return 'late-answer' as const
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			// NACK invalidates any partial. Still consume the remainder, but never publish it.
			if (event.type === 'computer.command.cancelled' && !this.pendingPointerId(event.command_id)) {
				if (event.command_id !== undefined && event.command_id !== this.active?.id)
					return this.protocol('screenCommandId')
				this.clearPointer()
				this.clearActive()
			} else {
				this.discardActive()
				if (this.active) this.active.interrupted = true
			}
			this.options.interrupted()
			return
		}

		if (event.type === 'computer.safety.started') {
			// A check that starts during another one continues the same review, as in the live session. A lost
			// finish must not discard every later answer: the review then ends, and never approves.
			clearTimeout(this.review?.timer)
			this.review = {
				deadline: performance.now() + PARTIAL_TIMEOUT_MS,
				timer: setTimeout(() => this.endReview('expired'), PARTIAL_TIMEOUT_MS),
			}
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			this.discardActive()
			this.endDragging()
			this.options.invalidate?.()
			return
		}
		if (event.type === 'computer.safety.finished') {
			if (event.outcome === 'allowed') this.clearReview()
			else if (SAFETY_ENDS.has(event.outcome)) this.endReview(event.outcome as SafetyEnd)
			else this.fail('safety')
			return
		}
		if (event.type !== 'computer.commands') return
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
			texts: [],
		}
		const updates = this.pointerPrefix(event.updates, batch, picture, missingTurn)
		if (!updates?.length) return
		// The move already bound the whole selection to its utterance. Its
		// streamed name may arrive after the speaker has started another one.
		const namingPointer = !!this.pointer
		const priorId = this.active?.id
		for (const update of updates) {
			const failure = this.update(update, batch, picture, livePicture)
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
			event.updates.length === 1 &&
			this.options.questionPending?.()
		)
			return this.dragOver(batch)
		if (batch.cancelled) {
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			this.discardActive()
			this.options.interrupted?.()
			return
		}
		// Native commands run in order, each answered on its own. The text intents of the same
		// packet are published below, in the same turn of the event loop.
		if (batch.natives.length && this.isReady()) this.options.native?.(batch.natives)
		this.dragOver(batch)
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
			const captured = recentScreenCapture(ntp, this.pictureFloor)
			if (
				this.reviewing ||
				!this.inspectAvailable ||
				typeof ntp !== 'number' ||
				captured === undefined
			) {
				if (batch.atomicInspect) this.diagnose('screenDroppedInspect')
				return
			}
			this.pictureFloor = captured
			this.options.inspect?.({
				sessionId: this.options.id,
				commandId: batch.inspect.id,
				captureNtp: ntp,
			})
			return
		}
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
			this.skipTexts(batch.texts)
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

	/** Move, click and a streamed name can straddle any number of packets.
	 * Only the text parser can publish an intent, after the entire packet
	 * passes validation. Reserve each pointer ID even if its picture is unusable. */
	private pointerPrefix(
		updates: unknown[],
		batch: CommandBatch,
		picture: PictureContext | undefined,
		missingTurn: boolean,
	): unknown[] | undefined {
		let i = 0
		const first = updates[0]
		// A move and click wait only a moment for their name. Anything else runs the click first.
		const waiting = this.pointer?.native
		if (waiting && this.pointer) {
			if (this.namesPointer(first)) {
				clearTimeout(waiting.timer)
				this.pointer.native = undefined
			} else this.clickNow(this.pointer)
		}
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
		clearTimeout(hint.hover)
		hint.hover = undefined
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
			// A move on its own is a hover in the live session. Wait a moment for a click that pairs with it.
			if (hint.move && this.hovers)
				hint.hover = setTimeout(() => {
					if (this.pointer !== hint) return
					this.placeMove(hint)
					this.clearPointer()
				}, NATIVE_CLICK_GRACE_MS)
			return
		}
		if (hint.move) {
			const click = updates[i++]
			// A move followed by a native command only places the pointer, as in the live session. A click
			// pairs with its move below, so that a name can still follow it.
			const pairs =
				record(click) && record(click.command) && click.command.type === 'computer.click'
			if (!pairs && this.nativeUpdate(click)) {
				if (this.hovers) this.placeMove(hint, batch)
				else {
					const placed =
						hint.context && !hint.rejection
							? liveMovePoint(hint.move, hint.context.size, this.pictureFloor)
							: undefined
					this.nativePointer = placed?.at
				}
				this.clearPointer()
				return updates.slice(i - 1)
			}
			// With Full access a new command after a move leaves the pointer where the move put it, and
			// runs as it would have without the move.
			if (!pairs && this.hovers && record(click) && click.op === 'begin') {
				this.placeMove(hint, batch)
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
			// Where the move put the pointer. The named check below also wants the click's own picture.
			const placed =
				hint.context && !hint.rejection
					? liveMovePoint(hint.move, hint.context.size, this.pictureFloor)
					: undefined
			hint.pair = livePointerPair([hint.move, click], hint.context?.size, this.pictureFloor)
			if (!hint.pair) hint.rejection ??= 'voiceIntentPoint'
			hint.clickId = clickId
			// With Full access the click runs where the move put the pointer, as in the live session, unless a
			// name begins right after it and asks for the named check instead.
			if (this.options.clicks && this.runsNative('computer.click') && record(click.command)) {
				// The move is answered only when the click runs here, not when a name asks for the check.
				// Its position is the one placed above, before the pair check could reject the picture.
				const move: NativeReady | undefined =
					hint.move && record(hint.move.command)
						? {
								id: hint.moveId,
								command: hint.move.command,
								...(placed ? { pointer: placed.at } : {}),
							}
						: undefined
				hint.move = undefined
				if (i === updates.length) {
					hint.native = {
						command: click.command,
						...(placed ? { pointer: placed.at } : {}),
						...(move ? { move } : {}),
						timer: setTimeout(() => this.clickNow(hint), NATIVE_CLICK_GRACE_MS),
					}
					return
				}
				if (!this.namesPointer(updates[i])) {
					this.nativePointer = placed?.at
					this.clearPointer()
					if (move) batch.natives.push(move)
					this.queueNative(clickId, click.command, batch, click, picture)
					return updates.slice(i)
				}
			}
			hint.move = undefined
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
			this.reviewing ||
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
		this.discardActive()
		batch.recovered ??= 'screenDroppedPointer'
		batch.inert = true
	}

	private reservePointer(update: Record<string, unknown>) {
		const id = update.command_id
		if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(id))
			return this.protocol('screenCommandId')
		if (this.seen.has(id)) return this.protocol('screenReplay')
		if (this.seen.size >= MAX_COMMANDS) return this.fail('limit')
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
		active.deadline = performance.now() + PARTIAL_TIMEOUT_MS
		active.timer = setTimeout(() => {
			if (this.active === active) this.expirePartial()
		}, PARTIAL_TIMEOUT_MS)
	}

	private expirePartial() {
		const { pointer, active } = this
		if (!pointer && !active) return
		if (!this.options.interrupted || this.reviewing || this.options.questionPending?.())
			return this.fail('interrupted')
		if (pointer) {
			this.seen.set(pointer.moveId, 'droppedTask')
			if (pointer.clickId) this.seen.set(pointer.clickId, 'droppedTask')
		}
		if (active) this.retirePartial(active.id, active.type, active.text)
		// A delayed click or name may not have an ID yet. Keep it attached to
		// the expired picture instead of interpreting it as a new utterance.
		const capture =
			pointer?.pair?.captureNtp ?? pointer?.move?.input_video_capture_ntp_ms ?? active?.captureNtp
		if (typeof capture === 'number' && Number.isSafeInteger(capture) && capture > 0)
			this.expiredCaptures.add(capture)
		this.expiredTurn = Math.max(this.expiredTurn, pointer?.turn ?? 0, active?.turn ?? 0)
		this.clearPointer()
		this.clearActive()
		this.pictureGap()
		// The original begin owns this rejection. A late ready must not borrow
		// the next utterance, cancel a running task or refresh its own deadline.
		this.options.unrecognized?.(pointer ? 'voiceIntentPointerTimeout' : 'voiceIntentPartial')
	}

	private retirePartial(id: string, type: string, text: string) {
		// Compare exactly the JS string's code units, even if a surrogate pair
		// straddles a packet boundary. Do not keep the old draft in the ID map.
		this.seen.set(id, {
			type,
			length: text.length,
			fragments: createHash('sha256').update(text, 'utf16le'),
		})
	}

	private clearActive() {
		clearTimeout(this.active?.timer)
		this.active = undefined
	}

	private clearPointer() {
		clearTimeout(this.pointer?.timer)
		clearTimeout(this.pointer?.hover)
		clearTimeout(this.pointer?.native?.timer)
		this.pointer = undefined
	}

	/** With Full access a move places the session's pointer and gets its own answer, as in the live session. It
	 * sends no input. The move's command goes first, before whatever followed it. */
	private placeMove(hint: PointerHint, batch?: CommandBatch) {
		if (!hint.move) return
		const ready = this.moveReady(hint)
		this.nativePointer = ready?.pointer
		if (!ready) return
		if (batch) batch.natives.push(ready)
		else if (this.isReady()) this.options.native?.([ready])
	}

	private moveReady(hint: PointerHint): NativeReady | undefined {
		const move = hint.move
		if (!move || !record(move.command)) return
		const placed =
			hint.context && !hint.rejection
				? liveMovePoint(move, hint.context.size, this.pictureFloor)
				: undefined
		return { id: hint.moveId, command: move.command, ...(placed ? { pointer: placed.at } : {}) }
	}

	private get hovers(): boolean {
		return !!this.options.clicks && this.runsNative('computer.click')
	}

	/** Runs the click of a move and click that no name followed, where the move put the pointer. */
	private clickNow(hint: PointerHint) {
		const native = hint.native
		const id = hint.clickId
		if (!native || this.pointer !== hint) return
		this.nativePointer = native.pointer
		this.clearPointer()
		if (id && this.runsNative('computer.click'))
			this.options.native?.([
				...(native.move ? [native.move] : []),
				{ id, command: native.command, ...(native.pointer ? { pointer: native.pointer } : {}) },
			])
	}

	private namesPointer(update: unknown) {
		return (
			record(update) &&
			(this.active
				? update.op !== 'begin'
				: update.op === 'begin' && update.command_type === COMMAND_TYPE)
		)
	}

	private drainExpired(
		id: string,
		expired: ExpiredCommand,
		update: Record<string, unknown>,
		batch: CommandBatch,
	): ScreenProtocolIssue | 'limit' | undefined {
		if (this.reviewing || this.options.questionPending?.()) return 'screenReplay'
		// Never detach a late fragment from its ID or let a neighboring command
		// appear to be a standalone request. No expired payload enters the parser.
		batch.expired++
		batch.inert = true
		if (update.op === 'delta') {
			if (
				expired.type !== COMMAND_TYPE ||
				update.field !== 'text' ||
				typeof update.append !== 'string' ||
				!update.append
			)
				return 'screenDelta'
			expired.length += update.append.length
			if (expired.length > MAX_TEXT_LENGTH) return 'limit'
			expired.fragments.update(update.append, 'utf16le')
			return
		}
		if (update.op !== 'ready') return 'screenReplay'
		const command = update.command
		if (!record(command)) return 'screenEnvelope'
		if (command.type !== expired.type) return 'screenCommandType'
		if (expired.type === COMMAND_TYPE) {
			if (typeof command.text !== 'string' || !command.text) return 'screenEnvelope'
			if (command.text.length > MAX_TEXT_LENGTH) return 'limit'
			if (
				expired.length &&
				(command.text.length !== expired.length ||
					!expired.fragments
						.digest()
						.equals(createHash('sha256').update(command.text, 'utf16le').digest()))
			)
				return 'screenMismatch'
		}
		if (expired.type === INSPECT_TYPE && Object.keys(command).length !== 1) return 'screenEnvelope'
		this.seen.set(id, 'reserved')
		batch.completed++
	}

	private update(
		update: unknown,
		batch: CommandBatch,
		picture?: PictureContext,
		livePicture?: LiveSelectionPicture,
	): ScreenProtocolIssue | 'limit' | 'interrupted' | undefined {
		if (!record(update)) return 'screenEnvelope'
		if (
			typeof update.command_id !== 'string' ||
			!/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(update.command_id)
		)
			return 'screenCommandId'
		const id = update.command_id
		if (update.op === 'cancelled' && this.pendingPointerId(id)) {
			if (this.reviewing || !this.options.interrupted) return 'interrupted'
			this.discardActive()
			if (this.active) this.active.interrupted = true
			batch.cancelled = true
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
		// A drag records only moves, pauses and its release. Anything else ends it, unsent.
		if (this.dragging && !this.nativeUpdate(update)) this.endDragging(batch)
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
			if (this.seen.size >= MAX_COMMANDS) return 'limit'
			this.seen.set(id, 'reserved')
			batch.completed++
			batch.atomicInspect = true
			batch.inspect = { id, capture: update.input_video_capture_ntp_ms }
			return
		}
		// A display label can arrive atomically, with no begin/delta sequence.
		// It is untrusted *display text* only. Ignore remote positioning and style.
		// In particular, a label containing an intent must never submit a task.
		if (
			update.op === 'ready' &&
			record(update.command) &&
			update.command.type === 'computer.label'
		) {
			if (this.active && (!this.options.interrupted || this.reviewing)) return 'screenLabelOverlap'
			if (this.seen.has(id)) return 'screenReplay'
			if (this.seen.size >= MAX_COMMANDS) return 'limit'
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
				return
			}
			if (this.reviewing) return
			const reply = parseVoiceIntent(JSON.stringify({ kind: 'reply', text }))
			if (reply?.kind === 'reply' && !/^[\[{]/u.test(reply.text))
				batch.results.push({ id, value: reply })
			else batch.unrecognized ??= 'voiceIntentReply'
			return
		}
		if (update.op === 'begin') {
			if (this.seen.has(id)) return 'screenReplay'
			if (this.active) {
				// After an interruption the service can begin the next command
				// instead of finishing the abandoned one. Only a read-only
				// answer may survive this overlap, even across batch boundaries.
				if (!this.active.interrupted || this.reviewing) return 'screenBeginOverlap'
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
				return 'screenCommandType'
			}
			const native = this.runsNative(type)
			if (this.seen.size >= MAX_COMMANDS) return 'limit'
			if (expired && type === COMMAND_TYPE) {
				this.retirePartial(id, type, '')
				batch.expired++
				batch.inert = true
				return
			}
			this.seen.set(id, 'reserved')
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
				...(native ? { native } : {}),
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
				this.reviewing ||
				update.op !== 'ready' ||
				!record(command) ||
				typeof command.type !== 'string'
			)
				return 'screenMissingBegin'
			// A keyboard, wheel or timing command can arrive whole, with no begin.
			if (this.runsNative(command.type)) {
				if ('append' in update || 'field' in update || 'command_type' in update)
					return 'screenEnvelope'
				if (this.seen.size >= MAX_COMMANDS) return 'limit'
				this.seen.set(id, 'reserved')
				this.queueNative(id, command, batch, update, picture)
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
			if (command.type === COMMAND_TYPE) {
				if (Object.keys(command).length !== 2 || typeof command.text !== 'string' || !command.text)
					return 'screenEnvelope'
				if (command.text.length > MAX_TEXT_LENGTH) return 'limit'
			}
			if (this.seen.size >= MAX_COMMANDS) return 'limit'
			this.seen.set(id, 'droppedTask')
			const captured = recentScreenCapture(update.input_video_capture_ntp_ms, this.pictureFloor)
			if (captured !== undefined) this.pictureFloor = captured
			batch.completed++
			batch.inert = true
			if (expired) {
				batch.expired++
				return
			}
			batch.began = true
			batch.recovered ??= unfamiliar ? 'screenDroppedUnknownReady' : 'screenDroppedReady'
			batch.unrecognized ??= 'voiceIntentCommand'
			return
		}
		if (active.id !== id) return 'screenCommandId'
		if (update.op === 'cancelled') {
			if (this.reviewing || !this.options.interrupted) return 'interrupted'
			this.clearActive()
			this.clearPointer()
			batch.cancelled = true
			return
		}
		if (update.op === 'delta') {
			if (
				active.type !== COMMAND_TYPE ||
				update.field !== 'text' ||
				typeof update.append !== 'string' ||
				!update.append
			)
				return 'screenDelta'
			if (active.text.length + update.append.length > MAX_TEXT_LENGTH) return 'limit'
			active.text += update.append
			return
		}
		if (!record(update.command)) return 'screenEnvelope'
		if (update.command.type !== active.type) return 'screenCommandType'
		this.clearActive()
		if (active.native && !active.discard && this.runsNative(active.type)) {
			this.queueNative(id, update.command, batch, update, picture)
			return
		}
		batch.completed++
		if (active.type === INSPECT_TYPE) {
			if (Object.keys(update.command).length !== 1) return 'screenEnvelope'
			const capture = update.input_video_capture_ntp_ms
			const same = active.captureNtp === undefined || active.captureNtp === capture
			batch.inspect = { id, capture: !active.discard && same ? capture : undefined }
			return
		}
		if (active.type !== COMMAND_TYPE) {
			batch.inert = true
			if (!active.discard) batch.unrecognized ??= 'voiceIntentCommand'
			return
		}
		if (typeof update.command.text !== 'string' || !update.command.text) return 'screenEnvelope'
		if (update.command.text.length > MAX_TEXT_LENGTH) return 'limit'
		if (active.text && active.text !== update.command.text) return 'screenMismatch'
		const hint = this.pointer
		this.clearPointer()
		if (active.discard) return
		batch.texts.push(id)
		// An unscoped begin can acquire a capture timestamp only at ready.
		// Do not let a stale frame authorize a task through that path.
		if (expiredPicture) {
			batch.expired++
			batch.inert = true
			return
		}
		if (
			hint &&
			(!hint.pair ||
				hint.pair.captureNtp !== active.captureNtp ||
				Object.keys(update.command).length !== 2)
		) {
			batch.unrecognized ??= hint.rejection ?? 'voiceIntentPoint'
			return
		}
		const result = hint
			? namedPointer(update.command.text, hint)
			: parseLiveIntent(update.command.text)
		if (!result) {
			batch.unrecognized ??= hint ? 'voiceIntentLabel' : rejectedLiveIntent(update.command.text)
			return
		}
		if (
			this.expiredTurn &&
			result.kind !== 'reply' &&
			result.kind !== 'clarify' &&
			((active.turn && active.turn <= this.expiredTurn) ||
				(picture?.turn && picture.turn <= this.expiredTurn) ||
				(livePicture && livePicture.speaking <= this.expiredTurn))
		) {
			this.diagnose('screenFrameTurn')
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
				this.diagnose('screenFrameLocal')
				batch.unrecognized ??= 'voiceIntentFrame'
				return
			}
			// Claim this frame before publishing. Another ID must not reuse it.
			this.pictureFloor = capturedAt
			if (result.kind === 'task' || draft) result.capturedAt = capturedAt
		}
		if (result.kind !== 'reply' && result.kind !== 'clarify' && active.beganAfterResult)
			batch.unrecognized ??= 'voiceIntentBatch'
		else batch.results.push({ id, value: result, clickId: hint?.clickId })
	}

	/** Nothing of these ran. Each is answered once, like any command a the live session session skips. */
	private skipTexts(ids: readonly string[]) {
		if (!ids.length || !this.options.interrupted || !this.isReady()) return
		if (this.options.questionPending?.()) return
		try {
			this.options.skipped?.(ids)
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

	private fail(reason: Exclude<ScreenVoiceFailure, 'protocol'>) {
		this.close()
		this.options.failed(reason)
	}

	/** Stop displaying the active command while still consuming its remaining wire updates. */
	discardActive(): void {
		this.clearPointer()
		if (this.active) this.active.discard = true
	}

	close(): void {
		this.phase = 'closed'
		this.dragging = 0
		this.clearReview()
		this.clearPointer()
		this.clearActive()
		this.seen.clear()
		this.expiredCaptures.clear()
	}
}
