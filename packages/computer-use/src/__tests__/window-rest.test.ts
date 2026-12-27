import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { A11yWaitResult } from '../a11y/interface.js'
import { type RestRequest, waitForRest } from '../a11y/rest.js'

/**
 * Waiting for a window after an input. The clock is the test's: each look at
 * the window takes the time the case says it takes.
 */

let now = 0
beforeEach(() => {
	now = 0
	vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

const still: A11yWaitResult = {
	changed: false,
	settled: true,
	settledMs: 120,
} as unknown as A11yWaitResult
const changing = { changed: true, settled: false, settledMs: 1000 } as unknown as A11yWaitResult
const busy = {
	changed: false,
	settled: true,
	settledMs: 1000,
	busy: true,
} as unknown as A11yWaitResult

/** A window that answers with `looks` in turn; the last one repeats. */
function window(...looks: (A11yWaitResult | Error)[]) {
	const asked: { timeoutMs?: number; kinds?: readonly string[] }[] = []
	return {
		asked,
		seq: async () => 7,
		waitForChange: async (request: { timeoutMs?: number; kinds?: readonly string[] }) => {
			asked.push(request)
			const answer = looks[Math.min(asked.length - 1, looks.length - 1)] as A11yWaitResult | Error
			now += asked.length === 1 ? 1000 : (request.timeoutMs ?? 0)
			if (answer instanceof Error) throw answer
			return answer
		},
	}
}

const request: RestRequest = { windowId: '501', budgetMs: 1000, maxMs: 4000 }
const rest = (host: ReturnType<typeof window>, extra: Partial<RestRequest> = {}) =>
	waitForRest(host as never, { ...request, ...extra })

describe('waiting for a window to come to rest', () => {
	it('answers at once for a window that did not change', async () => {
		const host = window(still)

		await expect(rest(host)).resolves.toEqual({ waitedMs: 120, changed: false })
		expect(host.asked).toHaveLength(1)
	})

	it.each([
		['still changing', changing],
		['busy', busy],
	])('looks again past the budget at a window that is %s, until it rests', async (_case, first) => {
		const host = window(first, changing, still)

		const result = await rest(host)

		expect(result.unfinished).toBeUndefined()
		expect(host.asked).toHaveLength(3)
		// Past the budget a clock or a terminal that ticks by itself holds nothing up.
		expect(host.asked[1]?.kinds).toEqual(['structure', 'location'])
	})

	it('stops at the ceiling and says the window was still moving', async () => {
		const host = window(changing)

		const result = await rest(host)

		expect(result).toMatchObject({ changed: true, unfinished: true })
		// Well past the budget of 1000, up to the last look that still fits under 4000.
		expect(result.waitedMs).toBe(3880)
	})

	it('has no longer limit than the budget when none is given', async () => {
		const host = window(changing)

		await rest(host, { maxMs: undefined })

		expect(host.asked).toHaveLength(1)
	})

	it('ends the wait as unfinished when a later look fails', async () => {
		const host = window(changing, new Error('the window is gone'))

		await expect(rest(host)).resolves.toMatchObject({ unfinished: true, changed: true })
		expect(host.asked).toHaveLength(2)
	})

	it('passes a stop on instead of answering for a stopped call', async () => {
		const stop = new AbortController()
		stop.abort()
		const host = window(changing, new Error('stopped'))

		await expect(waitForRest(host as never, request, stop.signal)).rejects.toThrow('stopped')
	})
})
