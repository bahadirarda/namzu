import { type VoiceIntent, parseVoiceIntent } from './voice-intent.js'

const MAX_EVENT_LENGTH = 65_536
const MAX_UPDATES = 64
const MAX_TEXT_LENGTH = 4096
const MAX_COMMANDS = 1024
const COMMAND_TYPE = 'computer.text'

const terminal = new Set([
	'error',
	'hangup',
	'session.closed',
	'session.error',
	'session.cancelled',
	'session.hangup',
	'computer.error',
	'computer.input.nack',
	'computer.command.cancelled',
	'computer.hangup',
])

function record(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const prototype: unknown = Object.getPrototypeOf(value)
	return prototype === Object.prototype || prototype === null
}

function decode(raw: unknown): Record<string, unknown> | undefined {
	if (typeof raw !== 'string') return record(raw) ? raw : undefined
	if (raw.length > MAX_EVENT_LENGTH) return
	try {
		const parsed: unknown = JSON.parse(raw)
		return record(parsed) ? parsed : undefined
	} catch {
		return
	}
}

interface ScreenVoiceEventsOptions {
	readonly id: string
	readonly result: (value: VoiceIntent) => void
	readonly failed: () => void
	readonly invalidate?: () => void
	readonly connected?: () => void
}

interface ActiveCommand {
	readonly id: string
	text: string
	discard: boolean
}

/** Admit only complete, sequential intent commands from the negotiated screen-and-mic session. */
export class ScreenVoiceEvents {
	private phase: 'opening' | 'ready' | 'closed' = 'opening'
	private nextBatch = 1
	private readonly seen = new Set<string>()
	private active?: ActiveCommand
	private reviewing = false

	constructor(private readonly options: ScreenVoiceEventsOptions) {}

	receive(raw: unknown): void {
		if (this.phase === 'closed') return
		const event = decode(raw)
		if (!event || typeof event.type !== 'string') {
			this.fail()
			return
		}

		if (this.phase === 'opening') {
			if (
				event.type !== 'session.created' ||
				!record(event.session) ||
				event.session.id !== this.options.id ||
				!this.options.id
			) {
				this.fail()
				return
			}
			this.phase = 'ready'
			this.options.connected?.()
			return
		}
		if (event.type === 'session.created' || terminal.has(event.type)) {
			this.fail()
			return
		}

		if (event.type === 'computer.safety.started') {
			if (this.reviewing) {
				this.fail()
				return
			}
			this.reviewing = true
			this.discardActive()
			this.options.invalidate?.()
			return
		}
		if (event.type === 'computer.safety.finished') {
			if (event.outcome === 'allowed') this.reviewing = false
			else this.fail()
			return
		}
		if (event.type !== 'computer.commands') return
		if (
			!Number.isSafeInteger(event.batch_seq) ||
			event.batch_seq !== this.nextBatch ||
			!Array.isArray(event.updates) ||
			event.updates.length === 0 ||
			event.updates.length > MAX_UPDATES
		) {
			this.fail()
			return
		}
		this.nextBatch++

		// A malformed update invalidates the entire batch before it can publish anything.
		const notifications: (() => void)[] = []
		for (const update of event.updates) {
			if (!this.update(update, notifications)) {
				this.fail()
				return
			}
		}
		for (const notify of notifications) {
			if (!this.isReady()) return
			notify()
		}
	}

	private isReady(): boolean {
		return this.phase === 'ready'
	}

	private update(update: unknown, notifications: (() => void)[]): boolean {
		if (
			!record(update) ||
			typeof update.command_id !== 'string' ||
			!/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(update.command_id)
		)
			return false
		const id = update.command_id
		if (update.op === 'begin') {
			if (
				this.active ||
				this.seen.has(id) ||
				this.seen.size >= MAX_COMMANDS ||
				update.command_type !== COMMAND_TYPE
			)
				return false
			this.seen.add(id)
			this.active = { id, text: '', discard: this.reviewing }
			notifications.push(() => this.options.invalidate?.())
			return true
		}
		const active = this.active
		if (!active || active.id !== id) return false
		if (update.op === 'delta') {
			if (
				update.field !== 'text' ||
				typeof update.append !== 'string' ||
				!update.append ||
				active.text.length + update.append.length > MAX_TEXT_LENGTH
			)
				return false
			active.text += update.append
			return true
		}
		if (
			update.op !== 'ready' ||
			!record(update.command) ||
			update.command.type !== COMMAND_TYPE ||
			typeof update.command.text !== 'string' ||
			!update.command.text ||
			update.command.text.length > MAX_TEXT_LENGTH ||
			(active.text && active.text !== update.command.text)
		)
			return false
		this.active = undefined
		if (active.discard) return true

		const result = parseVoiceIntent(update.command.text)
		if (!result) return false
		notifications.push(() => this.options.result(result))
		return true
	}

	private fail() {
		this.close()
		this.options.failed()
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
