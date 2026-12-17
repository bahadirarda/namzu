import type { ScreenInspection } from '../shared/control-bar-voice.js'
import { recentScreenCapture, selectionCapture } from './live-screen-point.js'
import { type LiveIntent, parseLiveIntent, parseVoiceIntent } from './voice-intent.js'

const MAX_EVENT_LENGTH = 65_536
const MAX_UPDATES = 64
const MAX_TEXT_LENGTH = 4096
const MAX_COMMANDS = 1024
const COMMAND_TYPE = 'computer.text'
const INSPECT_TYPE = 'computer.inspect'
// Accept only the framing of these commands. Their body never reaches a tool.
const inertTypes = new Set(['computer.click', 'computer.move', 'computer.task.activate'])

export type ScreenVoiceFailure =
	| 'handshake'
	| 'transport'
	| 'protocol'
	| 'safety'
	| 'interrupted'
	| 'limit'

/** Closed diagnostic codes only. Never send event fields or payloads to diagnostics. */
export type ScreenProtocolIssue =
	| 'screenEnvelope'
	| 'screenSequence'
	| 'screenReplay'
	| 'screenCommandType'
	| 'screenCommandId'
	| 'screenCommandState'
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

interface ScreenVoiceEventsOptions {
	readonly id: string
	readonly result: (value: LiveIntent) => void
	readonly interrupted?: () => void
	readonly failed: (reason: ScreenVoiceFailure) => void
	readonly issue?: (code: ScreenProtocolIssue) => void
	readonly unrecognized?: () => void
	readonly invalidate?: () => void
	readonly connected?: () => void
	readonly inspect?: (request: ScreenInspection) => void
}

interface ActiveCommand {
	readonly captureNtp: unknown
	readonly id: string
	readonly type: string
	readonly beganAfterResult: boolean
	text: string
	discard: boolean
}

interface CommandBatch {
	inspect?: { id: string; capture: unknown }
	began: boolean
	completed: number
	inert: boolean
	unrecognized: boolean
	cancelled?: boolean
	results: LiveIntent[]
}

/** Admit only complete, sequential intent commands from the negotiated screen-and-mic session. */
export class ScreenVoiceEvents {
	private phase: 'opening' | 'ready' | 'closed' = 'opening'
	private nextBatch = 1
	private readonly seen = new Set<string>()
	private active?: ActiveCommand
	private pictureFloor = 0
	private inspectAvailable = false
	private reviewing = false

	constructor(private readonly options: ScreenVoiceEventsOptions) {}

	receive(raw: unknown) {
		if (this.phase === 'closed') return
		if (typeof raw === 'string' && raw.length > MAX_EVENT_LENGTH) return this.fail('limit')
		const event = decode(raw)
		if (!event || typeof event.type !== 'string') {
			if (this.phase === 'opening') return this.fail('handshake')
			return this.protocol('screenEnvelope')
		}
		if (transportEnded.has(event.type)) return this.fail('transport')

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
		// A notification about a picture is neither a request nor an action receipt.
		if (event.type === 'computer.inspect.started') return
		if (event.type === 'computer.input.nack' || event.type === 'computer.command.cancelled') {
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			if (this.reviewing || !this.options.interrupted) return this.fail('interrupted')
			// NACK invalidates any partial. Still consume the remainder, but never publish it.
			if (event.type === 'computer.command.cancelled') {
				if (event.command_id !== undefined && event.command_id !== this.active?.id)
					return this.protocol('screenCommandId')
				this.active = undefined
			} else this.discardActive()
			this.options.interrupted()
			return
		}

		if (event.type === 'computer.safety.started') {
			if (this.reviewing) return this.fail('safety')
			this.reviewing = true
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			this.discardActive()
			this.options.invalidate?.()
			return
		}
		if (event.type === 'computer.safety.finished') {
			if (event.outcome === 'allowed') this.reviewing = false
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
			began: false,
			completed: 0,
			inert: false,
			unrecognized: false,
			results: [],
		}
		for (const update of event.updates) {
			const failure = this.update(update, batch)
			if (failure === 'limit' || failure === 'interrupted') return this.fail(failure)
			if (failure) return this.protocol(failure)
		}
		if (batch.cancelled) {
			this.pictureFloor = Math.max(this.pictureFloor, Date.now())
			this.discardActive()
			this.options.interrupted?.()
			return
		}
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
			if (this.reviewing || !this.inspectAvailable || typeof ntp !== 'number') return
			const captured = recentScreenCapture(ntp, this.pictureFloor)
			if (captured === undefined) return
			this.pictureFloor = captured
			this.options.inspect?.({
				sessionId: this.options.id,
				commandId: batch.inspect.id,
				captureNtp: ntp,
			})
			return
		}
		// A task must stand alone, including when a neighboring command crosses
		// the batch boundary. Never dispatch it before checking the whole batch.
		const mixedTask =
			(batch.completed > 1 || this.active !== undefined) &&
			batch.results.some((value) => value.kind !== 'reply' && value.kind !== 'clarify')
		if (batch.inert || batch.unrecognized || mixedTask) {
			// Drain an adjacent partial without publishing it. An inert command split
			// across batches is reported only after its matching ready arrives.
			if (this.active?.type === COMMAND_TYPE) this.discardActive()
			this.options.invalidate?.()
			if (this.isReady() && (batch.unrecognized || (mixedTask && !batch.inert)))
				this.options.unrecognized?.()
			return
		}
		if (batch.began) this.options.invalidate?.()
		for (const result of batch.results) {
			if (!this.isReady()) return
			this.options.result(result)
		}
	}

	private isReady(): boolean {
		return this.phase === 'ready'
	}

	private update(
		update: unknown,
		batch: CommandBatch,
	): ScreenProtocolIssue | 'limit' | 'interrupted' | undefined {
		if (!record(update)) return 'screenEnvelope'
		if (
			typeof update.command_id !== 'string' ||
			!/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(update.command_id)
		)
			return 'screenCommandId'
		const id = update.command_id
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
			this.seen.add(id)
			batch.completed++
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
			if (this.active) return 'screenCommandState'
			if (this.seen.has(id)) return 'screenReplay'
			if (this.seen.size >= MAX_COMMANDS) return 'limit'
			const { text, at } = update.command
			if (
				typeof text !== 'string' ||
				!Array.isArray(at) ||
				at.length !== 2 ||
				!at.every((n) => Number.isFinite(n) && Math.abs(n) <= 32768)
			)
				return 'screenEnvelope'
			this.seen.add(id)
			batch.completed++
			batch.began = true
			if (this.reviewing) return
			const reply = parseVoiceIntent(JSON.stringify({ kind: 'reply', text }))
			if (reply?.kind === 'reply' && !/^[\[{]/u.test(reply.text)) batch.results.push(reply)
			else batch.unrecognized = true
			return
		}
		if (update.op === 'begin') {
			if (this.seen.has(id)) return 'screenReplay'
			if (this.active) return 'screenCommandState'
			const type = update.command_type
			if (
				typeof type !== 'string' ||
				(type !== COMMAND_TYPE && type !== INSPECT_TYPE && !inertTypes.has(type))
			)
				return 'screenCommandType'
			if (this.seen.size >= MAX_COMMANDS) return 'limit'
			this.seen.add(id)
			this.active = {
				id,
				type,
				captureNtp: update.input_video_capture_ntp_ms,
				text: '',
				discard: this.reviewing,
				beganAfterResult: batch.completed > 0,
			}
			if (type !== INSPECT_TYPE) {
				batch.began = true
				if (type !== COMMAND_TYPE) batch.inert = true
			}
			return
		}
		if (update.op !== 'delta' && update.op !== 'ready' && update.op !== 'cancelled')
			return 'screenOperation'
		const active = this.active
		if (!active) return this.seen.has(id) ? 'screenReplay' : 'screenCommandState'
		if (active.id !== id) return 'screenCommandId'
		if (update.op === 'cancelled') {
			if (this.reviewing || !this.options.interrupted) return 'interrupted'
			this.active = undefined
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
		this.active = undefined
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
			if (!active.discard) batch.unrecognized = true
			return
		}
		if (typeof update.command.text !== 'string' || !update.command.text) return 'screenEnvelope'
		if (update.command.text.length > MAX_TEXT_LENGTH) return 'limit'
		if (active.text && active.text !== update.command.text) return 'screenMismatch'
		if (active.discard) return

		const result = parseLiveIntent(update.command.text)
		if (
			(result?.kind === 'task' && result.at) ||
			(result?.kind === 'mark' && result.mark !== 'clear')
		) {
			const capturedAt = selectionCapture(
				active.captureNtp,
				update.input_video_capture_ntp_ms,
				this.pictureFloor,
			)
			if (capturedAt === undefined) {
				batch.unrecognized = true
				return
			}
			// Claim this frame before publishing. Another ID must not reuse it.
			this.pictureFloor = capturedAt
			if (result.kind === 'task') result.capturedAt = capturedAt
		}
		if (
			!result ||
			(result.kind !== 'reply' && result.kind !== 'clarify' && active.beganAfterResult)
		)
			batch.unrecognized = true
		else batch.results.push(result)
	}

	private protocol(code: ScreenProtocolIssue) {
		this.close()
		try {
			this.options.issue?.(code)
		} catch {
			// A diagnostic failure cannot prevent the host from releasing media.
		}
		this.options.failed('protocol')
	}

	private fail(reason: Exclude<ScreenVoiceFailure, 'protocol'>) {
		this.close()
		this.options.failed(reason)
	}

	/** Stop displaying the active command while still consuming its remaining wire updates. */
	discardActive(): void {
		if (this.active) this.active.discard = true
	}

	close(): void {
		this.phase = 'closed'
		this.active = undefined
		this.seen.clear()
	}
}
