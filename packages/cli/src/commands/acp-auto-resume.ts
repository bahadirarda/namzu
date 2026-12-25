import type { SessionEvent } from '@namzu/sdk'
import { NOT_ASKED_AGAIN } from '../tui/turn-interruption.js'

/**
 * A provider that cannot answer for a while (a network drop, a server error, a rate limit) pauses
 * the turn on a checkpoint after the kernel's own short retries are spent. A person at the
 * keyboard should not have to press Try again for that: the host waits and resumes the same turn,
 * in view, a few times before it gives the pause to the person.
 */

/** How many times one run is resumed on its own before the pause is shown as a stop. */
export const AUTO_RESUME_MAX = 4

/** Waits before each automatic resume: 5 s, 15 s, 45 s, 2 min. */
export const AUTO_RESUME_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000, 120_000]

/** A provider that asks for longer than this is not waited out; the person decides. */
export const AUTO_RESUME_MAX_ASKED_MS = 5 * 60_000

type Paused = Extract<SessionEvent, { type: 'turn_paused' }>

const RESUMABLE_KINDS = new Set(['network', 'server', 'throttle'])

/**
 * Whether a pause is one a wait can fix: a retryable provider failure of the kinds the Retry
 * button also accepts, not a tool waiting on a person and not a provider that asked for a long
 * wait.
 */
export function isAutoResumable(event: SessionEvent): event is Paused {
	if (event.type !== 'turn_paused') return false
	if (event.handoff || event.failure?.retryable !== true || !event.providerError) return false
	if (!RESUMABLE_KINDS.has(event.providerError.kind)) return false
	// The service already ran a tool in the cut reply: asking again could repeat it.
	if (event.providerError.replayRisk === 'hosted_tool') return false
	const asked = event.providerError.retryAfterMs
	return asked === undefined || asked <= AUTO_RESUME_MAX_ASKED_MS
}

/**
 * A paused turn's words, for a live view and for saved history: one nothing will resume on its
 * own because a tool ran says so.
 */
export function pausedWords(message: string, replayRisk: unknown): string {
	return replayRisk === 'hosted_tool'
		? `${message.replace(/[.\s]+$/u, '')}. ${NOT_ASKED_AGAIN}`
		: message
}

function withRefusalToRepeat(event: SessionEvent): SessionEvent {
	if (event.type !== 'turn_paused' || !event.failure) return event
	const message = pausedWords(event.failure.message, event.providerError?.replayRisk)
	return message === event.failure.message
		? event
		: { ...event, failure: { ...event.failure, message } }
}

/** The wait before automatic resume number `attempt` (0 for the first); the provider's own delay wins when longer. */
export function autoResumeDelayMs(attempt: number, retryAfterMs?: number): number {
	const own = AUTO_RESUME_DELAYS_MS[Math.min(attempt, AUTO_RESUME_DELAYS_MS.length - 1)] ?? 5_000
	return typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
		? Math.max(own, retryAfterMs)
		: own
}

export interface AutoResumeRun {
	readonly stopReason?: string
}

export interface AutoResumeOptions<R extends AutoResumeRun> {
	/** The first run. It is given the event sink to use, which holds back a pause that will be resumed. */
	readonly run: (onEvent: (event: SessionEvent) => void) => Promise<R>
	/** Repeats the paused turn from its checkpoint. */
	readonly resume: (
		target: { turnId: string; checkpointId: string },
		onEvent: (event: SessionEvent) => void,
	) => Promise<R>
	/** The paused turn the engine can still resume, or `undefined` when it cannot (so the pause is shown). */
	readonly resumable: () => Promise<{ turnId: string; checkpointId: string } | undefined>
	readonly onEvent: (event: SessionEvent) => void
	readonly signal: AbortSignal
	readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
	readonly maxResumes?: number
	/**
	 * Subscribes to the person acting on this conversation (a new message, Try again, a model
	 * change, closing the reply). The callback ends the automatic wait at once and the pause is
	 * shown as a stop; returns the unsubscribe.
	 */
	readonly onPersonAction?: (wake: () => void) => () => void
	/**
	 * The last automatic resume ended on a connection that is still not there, so the turn waits
	 * for it. Not called for a wait the person ended.
	 */
	readonly onOutage?: (turnId: string) => void
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve()
		const done = (): void => {
			clearTimeout(timer)
			signal.removeEventListener('abort', done)
			resolve()
		}
		const timer = setTimeout(done, ms)
		signal.addEventListener('abort', done, { once: true })
	})
}

/**
 * Run a turn and, while it pauses on a failure a wait can fix, say so, wait and resume it. A pause
 * that will be resumed is held back from `onEvent` so the screen never shows the reply as stopped;
 * a pause that cannot be resumed, or that is still there after the last try, is delivered as it
 * would have been. The person stopping the turn, or acting on the conversation, ends the waiting at once.
 */
export async function runWithAutoResume<R extends AutoResumeRun>(
	options: AutoResumeOptions<R>,
): Promise<R> {
	const { signal, onEvent } = options
	const max = options.maxResumes ?? AUTO_RESUME_MAX
	const sleep = options.sleep ?? abortableSleep
	let attempts = 0
	let held: Paused | undefined
	const sink = (event: SessionEvent): void => {
		if (!signal.aborted && attempts < max && isAutoResumable(event)) {
			held = event
			return
		}
		if (!signal.aborted && isAutoResumable(event) && event.providerError?.kind === 'network')
			options.onOutage?.(event.turnId)
		onEvent(withRefusalToRepeat(event))
	}
	let result = await options.run(sink)
	while (held && !signal.aborted) {
		const paused: Paused = held
		const target = await options.resumable()
		// The person may have stopped the turn while it was looked up.
		if (signal.aborted || !target || target.turnId !== paused.turnId) break
		const delayMs = autoResumeDelayMs(attempts, paused.providerError?.retryAfterMs)
		onEvent({
			type: 'provider_retry',
			sessionId: paused.sessionId,
			turnId: paused.turnId,
			iteration: 0,
			attempt: attempts + 1,
			maxRetries: max,
			delayMs,
			code: paused.failure?.code ?? 'provider_error',
			...(paused.providerError?.status !== undefined
				? { status: paused.providerError.status }
				: {}),
			serverDirected: paused.providerError?.retryAfterMs !== undefined,
		})
		const waiting = new AbortController()
		let woke = false
		const wake = (): void => {
			woke = true
			waiting.abort()
		}
		const stopWatching = options.onPersonAction?.(wake)
		try {
			await sleep(delayMs, AbortSignal.any([signal, waiting.signal]))
		} finally {
			stopWatching?.()
		}
		// The person acted: the automatic wait is over and the pause is shown as it was.
		if (woke || signal.aborted) break
		attempts += 1
		held = undefined
		result = await options.resume(target, sink)
	}
	// Still held: nothing could resume it, or the person stopped the wait. Show it as it was.
	if (held) onEvent(held)
	return signal.aborted ? ({ ...result, stopReason: 'cancelled' } as R) : result
}
