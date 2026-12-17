import type { TaskOutcome } from './control-session.js'
import { type LiveScreenPoint, selectionCurrent } from './live-screen-point.js'

/**
 * Single owner for work started by a live screen session. No executable payloads
 * or permissions cross from the peer. An authorized turn can only submit a task
 * to the private computer kernel, which re-resolves and reviews each action.
 */
interface LiveHost {
	current(): boolean
	sameTarget(): boolean
	busy(): boolean
	reviewing(): boolean
	run(task: string, point?: LiveScreenPoint): Promise<void>
	halt(): void
	expired(): void
}
export class LiveScreenSession {
	private running = false
	private closed = false
	private revision = 0
	private next?: {
		task: string
		deadline: number
		revision: number
		replace: boolean
		point?: LiveScreenPoint
	}

	constructor(private readonly host: LiveHost) {}

	get working() {
		return this.running && !this.closed
	}

	/** Only one *new* utterance may wait. Never drop a user request to make room. */
	submit(task: string, replace = false, point?: LiveScreenPoint): boolean {
		if (point && !selectionCurrent(point)) return false
		if (this.closed || !this.host.current() || !this.host.sameTarget() || this.host.reviewing())
			return false
		if (this.running) {
			if (this.next && !replace) return false
			this.next = {
				task,
				deadline: performance.now() + 4000,
				revision: this.revision,
				replace,
				point,
			}
			if (replace) this.host.halt()
			return true
		}
		if (this.host.busy() || replace) return false
		this.running = true
		// run() paints running synchronously. Its promise acknowledges dispatch,
		// never completion or success. Only the private host can settle this turn.
		const token = ++this.revision
		void (point ? this.host.run(task, point) : this.host.run(task)).catch(() => {
			if (this.revision === token) this.reset()
		})
		return true
	}

	/** Called by the host on task completion, including cancellation and failure. */
	settled(outcome: TaskOutcome) {
		if (!this.running || this.host.busy()) return
		this.running = false
		const next = this.next
		this.next = undefined
		if (!next) return
		queueMicrotask(() => {
			if (this.closed || next.revision !== this.revision) return
			const expected = next.replace ? 'cancelled' : 'reported'
			if (
				outcome !== expected ||
				performance.now() >= next.deadline ||
				!this.submit(next.task, false, next.point)
			)
				this.host.expired()
		})
	}

	clearPending() {
		this.next = undefined
	}

	private reset() {
		this.revision++
		this.running = false
		this.next = undefined
	}

	interrupt() {
		const owned = this.running
		this.reset()
		if (owned && this.host.busy()) this.host.halt()
	}

	close() {
		this.closed = true
		this.interrupt()
	}
}
