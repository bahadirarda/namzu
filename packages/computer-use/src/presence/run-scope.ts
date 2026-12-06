/**
 * Whether a computer-use run is going on: the one source every part of the
 * screen signal reads (the screen-edge glow, the pill, the terminal row, the
 * Escape hint).
 *
 * A run begins with the first computer call of a turn and ends with the turn,
 * on a stop, when the screen lease is let go, or when the host lets go of its
 * helper for being idle. Between calls the model thinks; for
 * {@link RunScopeOptions.graceMs} the run stays `active`, so the signal does
 * not blink, and after that, with no call in flight, it is `waiting`: the glow
 * dims to a low steady strength, not off, so a person can tell the run is
 * alive. A new call makes it `active` again.
 */

export type RunState = 'idle' | 'active' | 'waiting'

export type RunEndReason = 'turn' | 'stop' | 'lease' | 'idle' | 'dispose'

export interface RunScopeOptions {
	/** How long after the last call the run stays `active`. Default 1500 ms. */
	readonly graceMs?: number
	/** For tests: how a timer is made and cancelled. */
	readonly setTimer?: (fn: () => void, ms: number) => unknown
	readonly clearTimer?: (handle: unknown) => void
}

export type RunListener = (state: RunState, reason?: RunEndReason) => void

export const DEFAULT_RUN_GRACE_MS = 1_500

export class RunScope {
	private current: RunState = 'idle'
	private inFlight = 0
	private timer: unknown
	private readonly listeners = new Set<RunListener>()
	private readonly graceMs: number
	private readonly setTimer: (fn: () => void, ms: number) => unknown
	private readonly clearTimer: (handle: unknown) => void

	constructor(options: RunScopeOptions = {}) {
		this.graceMs = options.graceMs ?? DEFAULT_RUN_GRACE_MS
		this.setTimer =
			options.setTimer ??
			((fn, ms) => {
				const handle = setTimeout(fn, ms)
				handle.unref?.()
				return handle
			})
		this.clearTimer =
			options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
	}

	get state(): RunState {
		return this.current
	}

	get running(): boolean {
		return this.current !== 'idle'
	}

	subscribe(listener: RunListener): () => void {
		this.listeners.add(listener)
		return () => {
			this.listeners.delete(listener)
		}
	}

	/** A computer call started. The first of a run begins it. */
	callStarted(): void {
		this.inFlight += 1
		this.cancelGrace()
		this.set('active')
	}

	/** A computer call ended. With none left in flight, the grace starts. */
	callFinished(): void {
		this.inFlight = Math.max(0, this.inFlight - 1)
		if (this.current === 'idle' || this.inFlight > 0) return
		this.cancelGrace()
		this.timer = this.setTimer(() => {
			this.timer = undefined
			if (this.inFlight === 0) this.set('waiting')
		}, this.graceMs)
	}

	/** The run is over. Nothing happens when none is going on. */
	end(reason: RunEndReason): void {
		this.cancelGrace()
		this.inFlight = 0
		if (this.current === 'idle') return
		this.current = 'idle'
		for (const listener of [...this.listeners]) listener('idle', reason)
	}

	private cancelGrace(): void {
		if (this.timer === undefined) return
		this.clearTimer(this.timer)
		this.timer = undefined
	}

	private set(next: RunState): void {
		if (next === this.current) return
		this.current = next
		for (const listener of [...this.listeners]) listener(next)
	}
}
