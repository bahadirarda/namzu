import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Departure, QUICK_WORDS_MS } from './quick-words.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('leaving what a pane shows for a pressed conversation', () => {
	it('waits for its words a moment, and then shows that it waits', () => {
		const leave = vi.fn()
		new Departure(leave).soon(() => true)
		vi.advanceTimersByTime(QUICK_WORDS_MS - 1)
		expect(leave).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(leave).toHaveBeenCalledOnce()
	})

	it('happens with the words where they come sooner, and once', () => {
		const leave = vi.fn()
		const departure = new Departure(leave)
		departure.soon(() => true)
		departure.now()
		departure.now()
		vi.runAllTimers()
		expect(leave).toHaveBeenCalledOnce()
	})

	it('does not happen once another conversation is wanted, or the opening is over', () => {
		const leave = vi.fn()
		new Departure(leave).soon(() => false)
		const over = new Departure(leave)
		over.soon(() => true)
		over.cancel()
		vi.runAllTimers()
		expect(leave).not.toHaveBeenCalled()
	})
})
