import type { ScreenClickResult } from '../shared/control-bar-voice.js'
import type { TaskOutcome } from './control-session.js'
import { type LiveScreenPoint, selectionCurrent } from './live-screen-point.js'

/**
 * Single owner for work started by a live screen session. No executable payloads
 * or permissions cross from the peer. An authorized turn can only submit a task
 * to the private computer kernel, which re-resolves and reviews each action.
 */
interface LiveHost {
	clickResult?(result: ScreenClickResult): void
	current(): boolean
	sameTarget(): boolean
	busy(): boolean
	reviewing(): boolean
	run(task: string, point?: LiveScreenPoint): Promise<void>
	halt(): void
	expired(): void
}
export class LiveScreenSession {
	private located = false
	private click?: Pick<ScreenClickResult, 'sessionId' | 'commandId'>
	private running = false
	private closed = false
	private revision = 0
	private next?: {
		task: string
		deadline: number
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
			// The task may already have ended while its terminal receipt waits for
			// host idle. Stopping now would discard that receipt, not cancel work.
			if (replace && !this.host.busy()) {
				this.clearPending()
				return false
			}
			const pending = this.next
			if (pending && !replace) {
				const expired =
					performance.now() >= pending.deadline ||
					(pending.point && Date.now() >= pending.point.expiresAt)
				if (pending.replace || !expired) return false
				this.skipQueuedClick(pending.point)
			}
			this.next = {
				task,
				deadline: performance.now() + 4000,
				replace,
				point,
			}
			if (replace) this.host.halt()
			return true
		}
		if (this.next || this.host.busy() || replace) return false
		// The private session already paints dispatch errors. The synchronous
		// return value confirms admission only, never execution.
		void this.begin(task, point).catch(() => undefined)
		return true
	}

	/** A person already approved this exact proposal. Own it for interruption
	 * and completion just like a direct turn, without granting direct mode. */
	async reviewed(task: string, point?: LiveScreenPoint) {
		if (
			this.closed ||
			this.running ||
			this.next ||
			this.host.busy() ||
			this.host.reviewing() ||
			(point && (!this.host.sameTarget() || !selectionCurrent(point)))
		)
			return false
		await this.begin(task, point)
		return true
	}

	private async begin(task: string, point?: LiveScreenPoint) {
		this.running = true
		this.located = !!point
		this.click =
			point?.clickId && !point.following
				? { sessionId: point.screenId, commandId: point.clickId }
				: undefined
		// run() paints running synchronously. Its promise acknowledges dispatch,
		// never completion or success. Only the private host can settle this turn.
		const token = ++this.revision
		try {
			await (point ? this.host.run(task, point) : this.host.run(task))
		} catch (error) {
			if (this.revision === token) this.reset()
			throw error
		}
	}

	/** Called by the host on task completion, including cancellation and failure. */
	settled(outcome: TaskOutcome) {
		if (!this.running || this.host.busy()) return
		const located = this.located
		this.running = false
		this.located = false
		const click = this.click
		this.click = undefined
		const next = this.next
		// Only the private operator can report a verified effect. A cancelled or
		// uncertain press must never invite an automatic retry by the peer.
		if (click && outcome === 'reported' && this.host.sameTarget())
			this.host.clickResult?.({ ...click, status: 'succeeded' })
		if (!next) return
		// Keep the slot revocable through handoff. A pause, permission prompt
		// or picture gap can still invalidate it before this microtask runs.
		queueMicrotask(() => {
			if (this.closed || this.next !== next) return
			this.next = undefined
			// Activation can change every pixel. A separately spoken request
			// can resolve its target afresh, but never reuse an earlier point.
			const completed =
				outcome === 'reported' || (outcome === 'activated' && !located && !next.point)
			if (next.replace ? outcome !== 'cancelled' : !completed) return this.host.expired()
			if (
				performance.now() >= next.deadline ||
				(next.point && Date.now() >= next.point.expiresAt)
			) {
				this.skipQueuedClick(next.point)
				return this.host.expired()
			}
			if (!this.submit(next.task, false, next.point)) this.host.expired()
		})
	}

	/** Only a queued, never dispatched press can be known to have expired.
	 * A missing receipt for an in-flight press is not evidence of a skip. */
	private skipQueuedClick(point?: LiveScreenPoint) {
		if (
			!point?.clickId ||
			point.following ||
			!this.host.current() ||
			!this.host.sameTarget() ||
			this.host.reviewing()
		)
			return
		this.host.clickResult?.({
			sessionId: point.screenId,
			commandId: point.clickId,
			status: 'skipped',
		})
	}

	clearPending() {
		this.next = undefined
	}

	pictureGap() {
		if (this.located) this.interrupt()
		else if (this.next?.point) this.clearPending()
	}

	private reset() {
		this.revision++
		this.located = false
		this.click = undefined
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
