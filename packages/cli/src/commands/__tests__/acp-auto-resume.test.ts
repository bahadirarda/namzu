import type { SessionEvent } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import {
	AUTO_RESUME_DELAYS_MS,
	autoResumeDelayMs,
	isAutoResumable,
	runWithAutoResume,
} from '../acp-auto-resume.js'

const paused = (
	over: Partial<Extract<SessionEvent, { type: 'turn_paused' }>> & {
		kind?: string
		retryAfterMs?: number
	} = {},
): SessionEvent =>
	({
		type: 'turn_paused',
		sessionId: 'ses_1',
		turnId: 'turn_1',
		checkpointId: 'chk_1',
		reason: 'overloaded',
		failure: { code: 'provider_error', message: 'overloaded', retryable: true },
		providerError: {
			kind: over.kind ?? 'server',
			providerId: 'p',
			status: 529,
			...(over.retryAfterMs !== undefined ? { retryAfterMs: over.retryAfterMs } : {}),
		},
		...over,
	}) as unknown as SessionEvent

const text = (value: string): SessionEvent =>
	({ type: 'message_delta', text: value }) as unknown as SessionEvent

describe('which pauses are waited out', () => {
	it('takes network, server and throttle failures that can be retried', () => {
		for (const kind of ['network', 'server', 'throttle'])
			expect(isAutoResumable(paused({ kind }))).toBe(true)
	})

	it('leaves a sign-in, a bad request, a tool waiting on a person and a long wait to the person', () => {
		for (const kind of ['auth', 'bad_request', 'credits', 'moderation'])
			expect(isAutoResumable(paused({ kind }))).toBe(false)
		expect(isAutoResumable(paused({ handoff: { reason: 'sign in' } } as never))).toBe(false)
		expect(isAutoResumable(paused({ kind: 'throttle', retryAfterMs: 3_600_000 }))).toBe(false)
		expect(isAutoResumable(text('hi'))).toBe(false)
	})

	it('backs off, and obeys a provider that asks for longer', () => {
		expect([0, 1, 2, 3, 9].map((n) => autoResumeDelayMs(n))).toEqual([
			...AUTO_RESUME_DELAYS_MS,
			AUTO_RESUME_DELAYS_MS.at(-1),
		])
		expect(autoResumeDelayMs(0, 30_000)).toBe(30_000)
		expect(autoResumeDelayMs(3, 1_000)).toBe(AUTO_RESUME_DELAYS_MS[3])
	})
})

describe('a turn that pauses on a failure a wait can fix', () => {
	function harness(script: Array<(onEvent: (e: SessionEvent) => void) => string>) {
		const seen: SessionEvent[] = []
		const waits: number[] = []
		let call = 0
		const next = async (onEvent: (e: SessionEvent) => void) => {
			const step = script[call++]
			if (!step) throw new Error('unscripted run')
			return { stopReason: step(onEvent) }
		}
		const run = (resumable = true, signal = new AbortController().signal) =>
			runWithAutoResume({
				run: next,
				resume: (_target, onEvent) => next(onEvent),
				resumable: async () =>
					resumable ? { turnId: 'turn_1', checkpointId: 'chk_1' } : undefined,
				onEvent: (event) => seen.push(event),
				signal,
				sleep: async (ms) => {
					waits.push(ms)
				},
			})
		return { seen, waits, run }
	}

	it('says it is retrying, resumes the same turn and finishes, never showing it as stopped', async () => {
		const { seen, waits, run } = harness([
			(emit) => {
				emit(text('partial'))
				emit(paused({ kind: 'server' }))
				return 'error'
			},
			(emit) => {
				emit(text('done'))
				return 'end_turn'
			},
		])
		const result = await run()
		expect(result.stopReason).toBe('end_turn')
		expect(waits).toEqual([5_000])
		expect(seen.map((event) => event.type)).toEqual([
			'message_delta',
			'provider_retry',
			'message_delta',
		])
		expect(seen[1]).toMatchObject({ attempt: 1, maxRetries: 4, delayMs: 5_000, status: 529 })
	})

	it('gives the pause to the person after the last try', async () => {
		const script = Array.from({ length: 5 }, () => (emit: (e: SessionEvent) => void) => {
			emit(paused({ kind: 'network' }))
			return 'error'
		})
		const { seen, waits, run } = harness(script)
		const result = await run()
		expect(result.stopReason).toBe('error')
		expect(waits).toEqual([...AUTO_RESUME_DELAYS_MS])
		expect(seen.filter((event) => event.type === 'provider_retry')).toHaveLength(4)
		expect(seen.at(-1)?.type).toBe('turn_paused')
		expect(seen.filter((event) => event.type === 'turn_paused')).toHaveLength(1)
	})

	it('shows the pause at once when the engine cannot resume it', async () => {
		const { seen, waits, run } = harness([
			(emit) => {
				emit(paused())
				return 'error'
			},
		])
		await run(false)
		expect(waits).toEqual([])
		expect(seen.map((event) => event.type)).toEqual(['turn_paused'])
	})

	it('stops waiting when the person stops the turn', async () => {
		const controller = new AbortController()
		const { seen, run } = harness([
			(emit) => {
				emit(paused())
				controller.abort()
				return 'error'
			},
		])
		const result = await run(true, controller.signal)
		expect(result.stopReason).toBe('cancelled')
		expect(seen.map((event) => event.type)).toEqual(['turn_paused'])
	})

	it('ends the wait at once when the person acts, and shows the pause as a stop', async () => {
		const seen: SessionEvent[] = []
		let wakeUp: (() => void) | undefined
		let resumed = 0
		const result = await runWithAutoResume({
			run: async (onEvent) => {
				onEvent(paused())
				return { stopReason: 'error' }
			},
			resume: async () => {
				resumed += 1
				return { stopReason: 'end_turn' }
			},
			resumable: async () => ({ turnId: 'turn_1', checkpointId: 'chk_1' }),
			onEvent: (event) => seen.push(event),
			signal: new AbortController().signal,
			onPersonAction: (wake) => {
				wakeUp = wake
				return () => {}
			},
			// A wait that only the signal can end, as a real one that lasts minutes.
			sleep: (_ms, signal) =>
				new Promise<void>((resolve) => {
					signal.addEventListener('abort', () => resolve(), { once: true })
					wakeUp?.()
				}),
		})
		expect(resumed).toBe(0)
		expect(result.stopReason).toBe('error')
		expect(seen.map((event) => event.type)).toEqual(['provider_retry', 'turn_paused'])
	})

	it('does not touch a failure that is not a pause', async () => {
		const { seen, waits, run } = harness([
			(emit) => {
				emit(paused({ kind: 'auth' }))
				return 'error'
			},
		])
		await run()
		expect(waits).toEqual([])
		expect(seen.map((event) => event.type)).toEqual(['turn_paused'])
	})
})
