/** The HID idle clock keeps moving during model waits, even if no tool is running. */
const POLL_MS = 250
/** The helper reports rounded milliseconds. Allow for rounding on both readings. */
const IDLE_MARGIN_MS = 2

interface InputReading {
	readonly idleMs: number
	readonly inputRevision?: number
	readonly actionRevision?: number
	readonly escapes?: number
}

/** What of the person's input ends the turn. Both are asked at each reading, and count by default. */
export interface InterventionRules {
	/** False keeps plain pointer movement from ending it. */
	readonly movementCounts?: () => boolean
	/** False keeps keys, buttons and scrolling from ending it as well. Escape still does. */
	readonly actionsCount?: () => boolean
}

interface IdleSample extends InputReading {
	readonly endedAt: number
}

interface Watch {
	readonly notify: () => void
	readonly rules: InterventionRules
	readonly timer: NodeJS.Timeout
	previous: IdleSample | undefined
	intervened: boolean
}

/** Only Escape ends the turn, so it counts also while one of Namzu's own cards is up. */
const escapeOnly = (watch: Watch): boolean => watch.rules.actionsCount?.() === false

/** One physical intervention invalidates the entire current turn. */
export class HumanIntervention {
	private watch: Watch | undefined
	private pending: Promise<void> | undefined
	private prompts = 0

	constructor(
		private readonly input: () => Promise<InputReading | undefined>,
		private readonly now = () => performance.now(),
	) {}

	start(notify: () => void, rules: InterventionRules = {}): () => void {
		this.stop()
		const timer = setInterval(() => {
			if (!this.pending) void this.sample()
		}, POLL_MS)
		timer.unref()
		const watch: Watch = {
			notify,
			rules,
			timer,
			previous: undefined,
			intervened: false,
		}
		this.watch = watch
		void this.check()
		return () => {
			if (this.watch === watch) this.stop()
		}
	}

	stop(): void {
		if (!this.watch) return
		clearInterval(this.watch.timer)
		this.watch = undefined
	}

	async check(): Promise<void> {
		const watch = this.watch
		if (!watch || watch.intervened) return
		while (this.pending) await this.pending
		if (this.watch === watch) await this.sample()
	}

	private async sample(): Promise<void> {
		const watch = this.watch
		if (!watch || watch.intervened || (this.prompts && !escapeOnly(watch))) return
		const pending = this.read(watch)
		this.pending = pending
		try {
			await pending
		} finally {
			if (this.pending === pending) this.pending = undefined
		}
	}

	private async read(watch: Watch): Promise<void> {
		const startedAt = this.now()
		const input = await this.input().catch(() => undefined)
		if (this.watch !== watch || (this.prompts && !escapeOnly(watch))) return
		if (!input || !Number.isFinite(input.idleMs)) return
		const previous = watch.previous
		watch.previous = { ...input, endedAt: this.now() }
		if (!previous) return
		// With no input, idle grows by at least the time between the two requests.
		// A reset can be visible even when the new idle value is greater than the old one.
		const intervened =
			previous.escapes !== undefined && input.escapes !== undefined && escapeOnly(watch)
				? input.escapes !== previous.escapes
				: previous.actionRevision !== undefined &&
						input.actionRevision !== undefined &&
						watch.rules.movementCounts?.() === false
					? input.actionRevision !== previous.actionRevision
					: previous.inputRevision !== undefined && input.inputRevision !== undefined
						? input.inputRevision !== previous.inputRevision
						: input.idleMs + IDLE_MARGIN_MS <
							previous.idleMs + Math.max(0, startedAt - previous.endedAt)
		if (intervened) {
			watch.intervened = true
			clearInterval(watch.timer)
			try {
				watch.notify()
			} catch {
				// A notification failure cannot restart the watch.
			}
		}
	}

	async duringPrompt<T>(work: () => Promise<T>): Promise<T> {
		if (!this.watch && !this.prompts) return work()
		await this.check()
		this.prompts += 1
		try {
			return await work()
		} finally {
			this.prompts -= 1
			if (this.watch && !this.prompts) {
				// What answered the card is not the person's use of the computer. An Escape count is
				// kept, so that a press while the card was up still ends the turn.
				if (!escapeOnly(this.watch)) this.watch.previous = undefined
				await this.check()
			}
		}
	}
}
