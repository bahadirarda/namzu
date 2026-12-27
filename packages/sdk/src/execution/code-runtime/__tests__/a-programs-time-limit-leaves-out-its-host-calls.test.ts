import { afterEach, describe, expect, it, vi } from 'vitest'

import type { RunCodeOptions } from '../types.js'
import { WorkerCodeRuntime } from '../worker.js'

/**
 * With `excludeHostCallTime` the program's time limit counts its own running
 * only: a host call that takes longer than the limit (a command waiting for a
 * person) does not end it, and Stop still does.
 */

afterEach(() => {
	vi.useRealTimers()
})

function run(extra: Partial<RunCodeOptions>) {
	return new WorkerCodeRuntime().run({
		source: 'await call("slow", {}); return "back"',
		allowedCalls: ['slow'],
		timeoutMs: 10_000,
		maxOutputBytes: 1024,
		onHostCall: async () => ({ ok: true, value: 'done' }),
		...extra,
	})
}

describe("a program's time limit and its host calls", () => {
	it.each([
		['is not spent while the host works', true, 'completed'],
		['is spent by the host call when the caller did not ask otherwise', false, 'timed-out'],
	])('%s', async (_name, excludeHostCallTime, status) => {
		vi.useFakeTimers()
		const result = await run({
			excludeHostCallTime,
			onHostCall: async () => {
				await vi.advanceTimersByTimeAsync(60_000)
				return { ok: true, value: 'done' }
			},
		})

		expect(result.outcome.status).toBe(status)
	})

	it('still ends at Stop while the host is working', async () => {
		const stop = new AbortController()
		const result = await run({
			excludeHostCallTime: true,
			signal: stop.signal,
			onHostCall: () => {
				stop.abort()
				return new Promise(() => {})
			},
		})

		expect(result.outcome.status).toBe('cancelled')
	})
})
