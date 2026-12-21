/** Two Escape presses this close together stop a live voice session, as in the live session. */
export const ESCAPE_STOP_MS = 1_000
/** How often the keyboard's Escape count is read while a live voice session runs. */
export const ESCAPE_READ_MS = 100

/**
 * Reads how many times the person pressed Escape on the keyboard, a count the helper keeps without
 * reading any window, and reports each new press. Two within {@link ESCAPE_STOP_MS} are a stop. One
 * reading after another, never two at once; a reading that fails or is absent changes nothing.
 */
export class EscapeStop {
	private last: number | undefined
	private pressedAt: number | undefined
	private readAt: number | undefined
	private timer: ReturnType<typeof setTimeout> | undefined
	private running = false

	constructor(
		private readonly read: () => Promise<number | undefined>,
		private readonly on: { readonly single: () => void; readonly double: () => void },
		private readonly now: () => number = () => performance.now(),
	) {}

	start() {
		if (this.running) return
		this.running = true
		this.schedule()
	}

	stop() {
		this.running = false
		if (this.timer) clearTimeout(this.timer)
		this.timer = undefined
		this.last = undefined
		this.pressedAt = undefined
		this.readAt = undefined
	}

	private schedule() {
		this.timer = setTimeout(() => void this.tick(), ESCAPE_READ_MS)
	}

	private async tick() {
		this.timer = undefined
		let count: number | undefined
		try {
			count = await this.read()
		} catch {
			count = undefined
		}
		if (!this.running) return
		if (count !== undefined) this.count(count)
		if (this.running) this.schedule()
	}

	private count(count: number) {
		const last = this.last
		const now = this.now()
		const since = this.readAt === undefined ? Number.POSITIVE_INFINITY : now - this.readAt
		this.last = count
		this.readAt = now
		// The first reading only sets where counting starts; a lower one is a restarted helper.
		if (last === undefined || count <= last) return
		// Two presses between readings are a stop only when the readings were close enough to tell.
		const both = count - last >= 2 && since <= ESCAPE_STOP_MS
		if (both || (this.pressedAt !== undefined && now - this.pressedAt <= ESCAPE_STOP_MS)) {
			this.pressedAt = undefined
			this.on.double()
			return
		}
		this.pressedAt = now
		this.on.single()
	}
}
