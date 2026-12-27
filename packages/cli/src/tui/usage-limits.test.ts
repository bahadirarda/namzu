import { describe, expect, it } from 'vitest'

import { spentResetAt } from './usage-limits.js'

/** When a used-up account opens again: what a waiting reply is timed by. */

type Entry = NonNullable<Parameters<typeof spentResetAt>[0]>
const entry = (...windows: object[]) => ({ provider: 'anthropic', windows }) as unknown as Entry
const full = (label: string, resetsAt?: number) => ({
	label,
	usedFraction: 1,
	rejected: false,
	...(resetsAt === undefined ? {} : { resetsAt }),
})

describe('when a spent allowance is back', () => {
	it('is when the last of the full windows has reset', () => {
		const windows = entry(full('Current session', 2_000), full('Current week (all models)', 5_000))
		expect(spentResetAt(windows, 1_000)).toBe(5_000)
	})

	it('counts a one-model week only when no shared window is full', () => {
		const one = full('Current week (Opus)', 9_000)
		expect(spentResetAt(entry(full('Current session', 2_000), one), 1_000)).toBe(2_000)
		expect(
			spentResetAt(entry({ ...full('Current session', 2_000), usedFraction: 0.4 }, one), 1_000),
		).toBe(9_000)
	})

	it('is not said where nothing is full, or no future time is named', () => {
		expect(spentResetAt(undefined, 1_000)).toBeUndefined()
		expect(spentResetAt(entry({ ...full('a', 2_000), usedFraction: 0.99 }), 1_000)).toBeUndefined()
		expect(spentResetAt(entry(full('a'), full('b', 500)), 1_000)).toBeUndefined()
		expect(
			spentResetAt(entry({ ...full('a', 2_000), usedFraction: 0.5, rejected: true }), 1_000),
		).toBe(2_000)
	})
})
