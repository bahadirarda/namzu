/**
 * A link to a pointer server that outlives its connection: what the Python client's live
 * session does with `Link`, `establish`, `connect_with_retry` and `play_try`
 * (`vla_client/session.py`).
 *
 * The link opens a connection, retrying as `RetryPlan` says, fits a view and warms its size up.
 * When the connection closes with a close after which a new one may serve (a drop, a restart, a
 * failed model call, a busy server, or a reply that never came), the link opens a new one at
 * once, in the background, and fits the last view again. A step waits for it within the step's
 * own time. A step a drop cut short plays once more, from where the pointer was last shown,
 * when no input went out or may have, the step was not stopped and time is left. Any other
 * close, and a server not reached within the plan, loses the link for good.
 *
 * Every connection of a link shares one input state: a new connection neither forgets the last
 * click, which keeps the double-click guard, nor begins a step while an earlier input is out.
 *
 * Like the connection, it opens nothing by itself: the socket factory, the frames and the clock
 * are given.
 */
import type { Platform, Rect } from './protocol.js'
import {
	type CloseInfo,
	MAX_STEP_TIMEOUT_MS,
	type OpenPointerOptions,
	type PointerClock,
	PointerConnection,
	type PointerFrames,
	PointerInputState,
	PointerServerError,
	type PointerSocketFactory,
	type PointerStepEnd,
	type PointerStepOptions,
	RECONNECTED_CLOSES,
	STEP_TIMEOUT_MS,
	inside,
	systemClock,
	untilAborted,
} from './session.js'

export interface RetryPlan {
	/** Connections tried before the link is lost, the first one included. */
	readonly attempts: number
	/** The wait after the first failure. It doubles after each one, up to `maxWaitMs`. */
	readonly firstWaitMs: number
	readonly maxWaitMs: number
	/** The wait after a busy server, which still holds an earlier client. */
	readonly busyWaitMs: number
	/** How long a server may stay busy. */
	readonly busyLimitMs: number
}

/** `RetryPlan` in `vla_client/session.py`. The busy limit is twice the server's 20 s ping. */
export const RETRY_PLAN: RetryPlan = {
	attempts: 10,
	firstWaitMs: 2_000,
	maxWaitMs: 30_000,
	busyWaitMs: 2_000,
	busyLimitMs: 40_000,
}

/** A warm-up frame that does not come in this time fails the fit. */
export const WARMUP_FRAME_MS = 10_000

export type PointerLinkPhase = 'opening' | 'ready' | 'reconnecting' | 'lost' | 'closed'

export interface PointerLinkState {
	readonly phase: PointerLinkPhase
	/** Why the link reconnects or was lost, in this client's words. */
	readonly reason?: string
}

export interface PointerLinkOptions {
	readonly url: string
	readonly socket: PointerSocketFactory
	readonly key?: string
	readonly packageVersion: string
	readonly platform?: Platform
	readonly clock?: PointerClock
	/** The display every view lies in. */
	readonly display: Rect
	/** The view fitted and warmed up first, inside the display. The display when not given. */
	readonly view?: Rect
	/** Frames of a capture rectangle, for the warm-ups and the steps. */
	readonly frames: PointerFrames
	readonly retry?: RetryPlan
	/** Called on every change of phase. */
	readonly onState?: (state: PointerLinkState) => void
}

export type PointerLinkStepOptions = Omit<PointerStepOptions, 'view' | 'capture' | 'frames'> & {
	/**
	 * The view to play in, inside the display. When it is not the view in use it is fitted, and
	 * a capture size this connection has not warmed up is warmed up, within the step's time.
	 */
	readonly view: Rect
}

/** Its `ms` counts from the call: a wait for a reconnect, a fit, and both tries of a replay. */
export type PointerLinkStepEnd = PointerStepEnd & {
	/** Whether a drop cut the step short and it played again. */
	readonly replayed: boolean
}

interface Linked {
	readonly connection: PointerConnection
	/** Capture sizes this connection warmed up, as `WxH`. */
	readonly warmed: Set<string>
	/** The view the server has now. Unknown while a fit is out, and after one failed. */
	viewing: { readonly wanted: Rect; readonly capture: Rect } | undefined
}

/** `Retries` in `vla_client/session.py`. */
class Retries {
	private failures = 0
	private nextWait: number
	private busySince: number | undefined

	constructor(
		private readonly plan: RetryPlan,
		private readonly clock: PointerClock,
	) {
		this.nextWait = plan.firstWaitMs
	}

	afterBusy(): number {
		const now = this.clock.now()
		this.busySince ??= now
		if (now - this.busySince >= this.plan.busyLimitMs)
			throw new PointerServerError(
				'busy',
				`The pointer server stayed busy for ${this.plan.busyLimitMs / 1000} s.`,
			)
		return this.plan.busyWaitMs
	}

	afterFailure(reason: string): number {
		this.failures++
		if (this.failures >= this.plan.attempts)
			throw new PointerServerError(
				'closed',
				`The pointer server was not reached in ${this.plan.attempts} attempts: ${reason}.`,
			)
		const wait = this.nextWait
		this.nextWait = Math.min(this.nextWait * 2, this.plan.maxWaitMs)
		return wait
	}
}

/**
 * How a failed open is retried (`connect_with_retry`): a busy server and an unreachable one are,
 * a refusal is not. A socket that closed before it opened is unreachable when its code is one a
 * new connection may serve after, or when there is none.
 */
function retryOf(error: unknown): 'busy' | 'failure' | undefined {
	if (!(error instanceof PointerServerError)) return undefined
	if (error.code === 'busy') return 'busy'
	if (error.code === 'timeout') return 'failure'
	if (error.code !== 'closed') return undefined
	const code = error.closeCode
	return code === undefined || RECONNECTED_CLOSES.has(code) ? 'failure' : undefined
}

function checkPlan(plan: RetryPlan): RetryPlan {
	const waits = [plan.firstWaitMs, plan.maxWaitMs, plan.busyWaitMs, plan.busyLimitMs]
	if (!Number.isSafeInteger(plan.attempts) || plan.attempts < 1 || plan.attempts > 100)
		throw new RangeError('a retry plan makes from 1 to 100 attempts')
	if (!waits.every((ms) => Number.isFinite(ms) && ms >= 0 && ms <= 600_000))
		throw new RangeError('a retry plan waits from 0 to 600000 ms')
	return plan
}

function sameRect(a: Rect, b: Rect): boolean {
	return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

/** Why the link failed, in this client's words, with no closing full stop. */
function reasonOf(error: unknown): string {
	const said =
		error instanceof PointerServerError ? error.message : 'the link could not be made again'
	return said.replace(/\.$/, '')
}

const stoppedBeforeBegin = () => new PointerServerError('aborted', 'Stopped before the step began.')

export class PointerLink {
	private phase: PointerLinkPhase = 'opening'
	private reason: string | undefined
	private current: Linked | undefined
	/** The background reconnect. Settles, never rejects, once the link is ready or lost. */
	private reconnecting: Promise<void> | undefined
	private readonly life = new AbortController()
	private readonly input = new PointerInputState()
	private readonly clock: PointerClock
	private readonly plan: RetryPlan
	private readonly display: Rect
	private readonly frames: PointerFrames
	private readonly connect: OpenPointerOptions
	/** The view a new connection fits: the last one fitted. */
	private wanted: Rect
	private stepping = false

	private constructor(private readonly options: PointerLinkOptions) {
		this.clock = options.clock ?? systemClock
		this.plan = checkPlan(options.retry ?? RETRY_PLAN)
		this.display = options.display
		this.frames = options.frames
		this.wanted = options.view ?? options.display
		if (!inside(this.wanted, this.display))
			throw new RangeError('the first view lies outside the display')
		this.connect = {
			url: options.url,
			socket: options.socket,
			...(options.key === undefined ? {} : { key: options.key }),
			packageVersion: options.packageVersion,
			...(options.platform === undefined ? {} : { platform: options.platform }),
			clock: this.clock,
			input: this.input,
		}
	}

	/** Opens a connection, retrying as the plan says, and fits the first view. */
	static async open(options: PointerLinkOptions, signal?: AbortSignal): Promise<PointerLink> {
		const link = new PointerLink(options)
		if (signal?.aborted) throw new PointerServerError('aborted', 'The link was stopped.')
		const stop = () => link.close()
		signal?.addEventListener('abort', stop, { once: true })
		try {
			link.install(await link.establish(link.life.signal))
			// Stopped after the last reply came, before the link was handed out.
			if (link.phase === 'closed') throw new PointerServerError('aborted', 'The link was stopped.')
		} catch (error) {
			link.close()
			if (signal?.aborted) throw new PointerServerError('aborted', 'The link was stopped.')
			throw error
		} finally {
			signal?.removeEventListener('abort', stop)
		}
		return link
	}

	get state(): PointerLinkState {
		return this.reason === undefined
			? { phase: this.phase }
			: { phase: this.phase, reason: this.reason }
	}

	/**
	 * Plays one pointer step. The wait for a reconnect and a fit of a new view count against its
	 * time. A drop that cut it short before any input plays it once more. Rejects only for a step
	 * that never began: stopped, out of time, on a lost link, or when the view did not fit.
	 */
	async runStep(options: PointerLinkStepOptions): Promise<PointerLinkStepEnd> {
		const timeoutMs = options.timeoutMs ?? STEP_TIMEOUT_MS
		if (!(timeoutMs > 0 && timeoutMs <= MAX_STEP_TIMEOUT_MS))
			throw new RangeError(
				`a step times out after more than 0 and at most ${MAX_STEP_TIMEOUT_MS} ms`,
			)
		if (!inside(options.view, this.display))
			throw new RangeError('the view lies outside the display')
		if (this.stepping) throw new PointerServerError('busy', 'A pointer step is already playing.')
		const signal = options.signal
		if (signal?.aborted) throw stoppedBeforeBegin()
		const started = this.clock.now()
		const deadline = started + timeoutMs
		const timeLeft = () => !signal?.aborted && this.clock.now() < deadline
		this.stepping = true
		try {
			let start = options.start
			let replayed = false
			/** The try a drop cut short, which plays again. */
			let cut: PointerStepEnd | undefined
			for (;;) {
				let linked: Linked | undefined
				let end: PointerStepEnd
				try {
					linked = await this.ready(deadline, signal)
					const capture = await this.fit(linked, options.view, signal)
					const left = deadline - this.clock.now()
					if (left <= 0) throw new PointerServerError('timeout', 'No time was left for the step.')
					end = await linked.connection.runStep({
						...options,
						capture,
						frames: this.frames,
						start,
						timeoutMs: left,
					})
				} catch (error) {
					// This try never began. A replay that cannot begin leaves the try it would replay.
					if (cut) return this.result(cut, started, false)
					const droppedFirst =
						error instanceof PointerServerError &&
						error.code === 'closed' &&
						linked?.connection.closed?.reconnects === true
					if (droppedFirst && !replayed && timeLeft()) {
						replayed = true
						continue
					}
					throw error
				}
				if (
					!replayed &&
					end.how === 'dropped' &&
					end.close.reconnects &&
					!end.acted &&
					timeLeft()
				) {
					replayed = true
					cut = end
					start = end.position
					continue
				}
				return this.result(end, started, replayed)
			}
		} finally {
			this.stepping = false
		}
	}

	/** Keeps an idle server from stopping. Skipped while the link is down. */
	keepalive(): void {
		const connection = this.current?.connection
		if (!connection || connection.closed) return
		try {
			connection.keepalive()
		} catch {
			// The close that follows is handled where it is seen.
		}
	}

	close(): void {
		if (this.phase === 'closed') return
		this.setPhase('closed', undefined)
		this.life.abort()
		const current = this.current
		this.current = undefined
		current?.connection.close()
	}

	private result(end: PointerStepEnd, started: number, replayed: boolean): PointerLinkStepEnd {
		return { ...end, ms: Math.round(this.clock.now() - started), replayed }
	}

	private setPhase(phase: PointerLinkPhase, reason: string | undefined): void {
		this.phase = phase
		this.reason = reason
		try {
			this.options.onState?.(this.state)
		} catch {
			// A listener cannot break the link.
		}
	}

	/** `establish`: connects as the plan says and fits the view, and tries again after a drop. */
	private async establish(signal: AbortSignal): Promise<Linked> {
		const retries = new Retries(this.plan, this.clock)
		for (;;) {
			let connection: PointerConnection
			try {
				connection = await PointerConnection.open({ ...this.connect, signal })
			} catch (error) {
				const retry = retryOf(error)
				if (retry === undefined) throw error
				await this.pause(
					retry === 'busy' ? retries.afterBusy() : retries.afterFailure(reasonOf(error)),
					signal,
				)
				continue
			}
			const linked: Linked = { connection, warmed: new Set(), viewing: undefined }
			try {
				await this.fit(linked, this.wanted, signal)
				return linked
			} catch (error) {
				const closed = connection.closed
				connection.close()
				const lost = error instanceof PointerServerError && error.code === 'closed'
				if (!(lost && closed?.reconnects)) throw error
				await this.pause(retries.afterFailure(closed.reason), signal)
			}
		}
	}

	private async pause(ms: number, signal: AbortSignal): Promise<void> {
		await this.clock.wait(ms, signal)
		if (signal.aborted) throw new PointerServerError('aborted', 'The link was stopped.')
	}

	private install(linked: Linked): void {
		if (this.phase === 'closed') {
			linked.connection.close()
			return
		}
		this.current = linked
		this.setPhase('ready', undefined)
		void linked.connection.whenClosed().then((info) => this.dropped(linked, info))
	}

	/** The connection in use closed: reconnect, or lose the link. Only once per connection. */
	private dropped(linked: Linked, info: CloseInfo): void {
		if (this.current !== linked || this.phase === 'closed') return
		this.current = undefined
		if (!info.reconnects) {
			this.setPhase('lost', info.reason)
			return
		}
		// Kept before the phase is told, so a step the listener begins waits on this reconnect.
		this.reconnecting = this.establish(this.life.signal).then(
			(next) => this.install(next),
			(error: unknown) => {
				if (this.phase !== 'closed') this.setPhase('lost', reasonOf(error))
			},
		)
		this.setPhase('reconnecting', info.reason)
	}

	/** The connection to play on, once there is one, within the step's time. */
	private async ready(deadline: number, signal: AbortSignal | undefined): Promise<Linked> {
		for (;;) {
			const current = this.current
			if (current) {
				const closed = current.connection.closed
				if (!closed) return current
				// Closed a moment ago, before its close was seen.
				this.dropped(current, closed)
				continue
			}
			if (this.phase === 'lost')
				throw new PointerServerError('closed', `The pointer server link is lost: ${this.reason}.`)
			if (this.phase !== 'reconnecting')
				throw new PointerServerError('closed', 'The pointer server link is closed.')
			if (signal?.aborted) throw stoppedBeforeBegin()
			const left = deadline - this.clock.now()
			if (left <= 0)
				throw new PointerServerError('timeout', 'The pointer server was not back in time.')
			const stop = new AbortController()
			const stopNow = () => stop.abort()
			signal?.addEventListener('abort', stopNow, { once: true })
			void this.clock.wait(left, stop.signal).then(stopNow)
			try {
				await untilAborted(this.reconnecting ?? Promise.resolve(), stop.signal)
			} finally {
				stop.abort()
				signal?.removeEventListener('abort', stopNow)
			}
		}
	}

	/**
	 * `fit_view`: sets the view unless it is the one in use, and warms a new capture size up.
	 * Until it is done the server's view is unknown, so a fit that fails is done again next time.
	 */
	private async fit(linked: Linked, wanted: Rect, signal: AbortSignal | undefined): Promise<Rect> {
		const viewing = linked.viewing
		if (viewing && sameRect(viewing.wanted, wanted)) return viewing.capture
		linked.viewing = undefined
		const capture = await linked.connection.setView(this.display, wanted, signal)
		const size = `${capture.w}x${capture.h}`
		if (!linked.warmed.has(size)) {
			await linked.connection.warmUp(await this.warmupFrame(capture, signal), signal)
			linked.warmed.add(size)
		}
		linked.viewing = { wanted, capture }
		this.wanted = wanted
		return capture
	}

	private async warmupFrame(capture: Rect, signal: AbortSignal | undefined): Promise<Uint8Array> {
		const stop = new AbortController()
		const stopNow = () => stop.abort()
		if (signal?.aborted) stop.abort()
		signal?.addEventListener('abort', stopNow, { once: true })
		void this.clock.wait(WARMUP_FRAME_MS, stop.signal).then(stopNow)
		try {
			const frame = Promise.resolve().then(() => this.frames(capture, stop.signal))
			const taken = await untilAborted(frame, stop.signal)
			if (taken) return taken.value
		} catch {
			if (!stop.signal.aborted)
				throw new PointerServerError('frame', 'A warm-up frame could not be taken.')
		} finally {
			stop.abort()
			signal?.removeEventListener('abort', stopNow)
		}
		if (signal?.aborted) throw new PointerServerError('aborted', 'Stopped during the warm-up.')
		throw new PointerServerError('timeout', 'No warm-up frame in time.')
	}
}
