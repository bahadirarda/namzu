import { describe, expect, it, vi } from 'vitest'
import { computerStopItems } from './computer-stop-menu.js'

describe('the Stop computer use entries', () => {
	it('are absent while no run is going on', () => {
		expect(computerStopItems([], vi.fn())).toEqual([])
	})

	it('are one plain entry for one run, and it stops that run', () => {
		const stop = vi.fn()
		const items = computerStopItems([{ sessionId: 's1', app: 'Notepad' }], stop)
		expect(items.map((item) => item.label)).toEqual(['Stop computer use'])
		items[0]?.click?.()
		expect(stop).toHaveBeenCalledExactlyOnceWith('s1')
	})

	it('are one per run plus Stop all computer use for several', () => {
		const stop = vi.fn()
		const items = computerStopItems(
			[
				{ sessionId: 's1', app: 'Notepad' },
				{ sessionId: 's2', app: 'your computer' },
			],
			stop,
		)
		expect(items.map((item) => item.label)).toEqual([
			'Stop computer use in Notepad',
			'Stop computer use in your computer',
			'Stop all computer use',
		])
		items[1]?.click?.()
		expect(stop).toHaveBeenLastCalledWith('s2')
		items[2]?.click?.()
		expect(stop.mock.calls.map((call) => call[0])).toEqual(['s2', 's1', 's2'])
	})

	it('number runs that share an application', () => {
		const items = computerStopItems(
			[
				{ sessionId: 's1', app: 'Notepad' },
				{ sessionId: 's2', app: 'Notepad' },
			],
			vi.fn(),
		)
		expect(items.map((item) => item.label)).toEqual([
			'Stop computer use in Notepad (1)',
			'Stop computer use in Notepad (2)',
			'Stop all computer use',
		])
	})
})
