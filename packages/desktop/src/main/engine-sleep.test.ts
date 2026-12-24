import { describe, expect, it } from 'vitest'
import { SLEEP_IDLE_MS, SLEEP_MIN_IDLE_MS, engineCap, planSleep } from './engine-sleep.js'

const GiB = 1024 ** 3
const policy = { idleMs: SLEEP_IDLE_MS, minIdleMs: SLEEP_MIN_IDLE_MS, cap: 3 }
const engine = (id: string, idleMs: number, sleepable = true) => ({ id, idleMs, sleepable })

describe('how many engines a computer keeps awake', () => {
	it('is six at least, and one more for every 3 GiB of memory', () => {
		expect(engineCap(8 * GiB)).toBe(6)
		expect(engineCap(16 * GiB)).toBe(6)
		expect(engineCap(32 * GiB)).toBe(10)
		expect(engineCap(96 * GiB)).toBe(32)
	})
})

describe('which engines go to sleep', () => {
	it('stops an engine unused for the idle time, and keeps one used a moment ago', () => {
		const plan = planSleep([engine('old', SLEEP_IDLE_MS), engine('new', 5_000)], 2, policy)
		expect(plan).toEqual([{ id: 'old', reason: 'idle' }])
	})
	it('never stops an engine that has something running, however long it was unused', () => {
		expect(planSleep([engine('busy', SLEEP_IDLE_MS * 10, false)], 1, policy)).toEqual([])
	})
	it('stops the longest unused beyond the cap, but only ones unused for the minimum', () => {
		const awake = [
			engine('a', 70_000),
			engine('b', 200_000),
			engine('c', 10_000),
			engine('d', 90_000),
			engine('e', 5_000),
		]
		const plan = planSleep(awake, 5, policy)
		// Five awake, cap three: the two longest unused go; the others are too recent.
		expect(plan).toEqual([
			{ id: 'b', reason: 'cap' },
			{ id: 'd', reason: 'cap' },
		])
	})
	it('counts engines that cannot be stopped against the cap', () => {
		const plan = planSleep(
			[
				engine('busy1', 0, false),
				engine('busy2', 0, false),
				engine('busy3', 0, false),
				engine('x', 90_000),
			],
			4,
			policy,
		)
		expect(plan).toEqual([{ id: 'x', reason: 'cap' }])
	})
	it('leaves everything alone at or under the cap', () => {
		expect(planSleep([engine('a', 120_000), engine('b', 300_000)], 2, policy)).toEqual([])
	})
	it('keeps one engine awake under memory pressure and stops the rest that were unused for the minimum', () => {
		const plan = planSleep(
			[engine('a', 70_000), engine('b', 80_000), engine('fresh', 1_000)],
			3,
			policy,
			true,
		)
		expect(plan).toEqual([
			{ id: 'b', reason: 'memory' },
			{ id: 'a', reason: 'memory' },
		])
	})
})

describe('when memory is short', () => {
	it('is under a twelfth free', async () => {
		const { lowOnMemory } = await import('./engine-sleep.js')
		expect(lowOnMemory(1 * GiB, 16 * GiB, 'linux')).toBe(true)
		expect(lowOnMemory(2 * GiB, 16 * GiB, 'linux')).toBe(false)
		expect(lowOnMemory(1 * GiB, 16 * GiB, 'win32')).toBe(true)
	})
	it('is never read from the free count of a Mac, which leaves out memory given back on demand', async () => {
		const { lowOnMemory } = await import('./engine-sleep.js')
		expect(lowOnMemory(0, 16 * GiB, 'darwin')).toBe(false)
	})
})
