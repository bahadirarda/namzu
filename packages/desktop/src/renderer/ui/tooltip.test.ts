import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { disabledTip } from './tooltip.js'

describe('the tip of a button that cannot be pressed', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	const tip = () => {
		const said: boolean[] = []
		return { said, ...disabledTip((open) => said.push(open)) }
	}

	it('comes after a wait and stays a moment once the pointer has left', () => {
		const { said, open, close } = tip()
		open()
		vi.advanceTimersByTime(299)
		expect(said).toEqual([])
		vi.advanceTimersByTime(1)
		expect(said).toEqual([true])
		close()
		vi.advanceTimersByTime(199)
		expect(said).toEqual([true])
		vi.advanceTimersByTime(1)
		expect(said).toEqual([true, false])
	})

	it('stays when the pointer is back before it has gone', () => {
		const { said, open, close } = tip()
		open()
		vi.advanceTimersByTime(300)
		close()
		vi.advanceTimersByTime(100)
		open()
		vi.advanceTimersByTime(1_000)
		expect(said).toEqual([true])
		close()
		vi.advanceTimersByTime(200)
		expect(said).toEqual([true, false])
	})

	it('never comes for a pointer that only passes over', () => {
		const { said, open, close } = tip()
		open()
		vi.advanceTimersByTime(100)
		close()
		vi.advanceTimersByTime(1_000)
		expect(said).not.toContain(true)
	})
})
