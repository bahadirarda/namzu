import { describe, expect, it, vi } from 'vitest'
import { createWakeRecheck } from './wake.js'

describe('wake recheck', () => {
	it('runs once for a resume and an unlock that arrive together', async () => {
		let t = 1000
		const recheck = vi.fn(async () => undefined)
		const wake = createWakeRecheck({ recheck, now: () => t })
		wake()
		await Promise.resolve()
		t += 200
		wake()
		expect(recheck).toHaveBeenCalledTimes(1)
	})
	it('runs again after the quiet window', async () => {
		let t = 1000
		const recheck = vi.fn(async () => undefined)
		const wake = createWakeRecheck({ recheck, now: () => t, quietMs: 5000 })
		wake()
		await new Promise((r) => setTimeout(r, 0))
		t += 6000
		wake()
		expect(recheck).toHaveBeenCalledTimes(2)
	})
	it('swallows a failed recheck', async () => {
		const wake = createWakeRecheck({
			recheck: async () => {
				throw new Error('x')
			},
			now: () => 0,
		})
		expect(() => wake()).not.toThrow()
		await new Promise((r) => setTimeout(r, 0))
	})
})
