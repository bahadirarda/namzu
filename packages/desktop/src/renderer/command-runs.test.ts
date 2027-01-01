import { describe, expect, it, vi } from 'vitest'
import { CommandRuns } from './command-runs.js'

describe('the lines run from replies', () => {
	it('keeps what each block last ran, and hears nothing more of the run it replaced', () => {
		const runs = new CommandRuns()
		const listener = vi.fn()
		runs.subscribe(listener)
		const first = runs.start('a', { conversation: 'c', tabId: '1' })
		first({ output: 'one' })
		const second = runs.start('a', { conversation: 'c', tabId: '2' })
		first({ output: 'late', running: false })
		expect(runs.get('a')).toEqual({ conversation: 'c', tabId: '2', running: true, output: '' })
		expect(runs.busy('c')).toBe(true)
		expect(runs.busy('d')).toBe(false)
		listener.mockClear()
		second({ output: '' })
		expect(listener).not.toHaveBeenCalled()
		second({ running: false, output: 'two' })
		expect(listener).toHaveBeenCalledTimes(1)
		expect(runs.busy('c')).toBe(false)
	})

	it('drops the oldest ended run past its limit, never one still running', () => {
		const runs = new CommandRuns()
		runs.start('running', { conversation: 'c', tabId: 't' })
		for (let n = 0; n < 200; n++)
			runs.start(`k${n}`, { conversation: 'c', tabId: `${n}` })({ running: false })
		expect(runs.get('running')).toBeDefined()
		expect(runs.get('k0')).toBeUndefined()
		expect(runs.get('k1')).toBeDefined()
	})
})
