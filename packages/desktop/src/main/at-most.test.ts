import { afterEach, expect, it, vi } from 'vitest'
import { atMost } from './at-most.js'

afterEach(() => vi.useRealTimers())

it('goes on after the limit when the work never ends, and not before', async () => {
	vi.useFakeTimers()
	const done = vi.fn()
	void atMost(new Promise(() => {}), 1_000).then(done)
	await vi.advanceTimersByTimeAsync(999)
	expect(done).not.toHaveBeenCalled()
	await vi.advanceTimersByTimeAsync(1)
	expect(done).toHaveBeenCalledOnce()
})

it('goes on with the work and leaves no timer behind; a failure is thrown', async () => {
	vi.useFakeTimers()
	await atMost(Promise.resolve(), 1_000)
	await expect(atMost(Promise.reject(new Error('no')), 1_000)).rejects.toThrow('no')
	expect(vi.getTimerCount()).toBe(0)
})
