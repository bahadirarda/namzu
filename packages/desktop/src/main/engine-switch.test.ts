import { describe, expect, it } from 'vitest'
import { EngineSwitcher } from './engine-switch.js'

function setup(over: { gaveUp?: boolean } = {}) {
	const state = {
		target: '70.2.2' as string | undefined,
		hostVersion: '70.2.0',
		busy: false,
		skipped: 0,
		startsOnNew: true,
		restarts: 0,
		said: [] as string[],
	}
	const switcher = new EngineSwitcher({
		target: () => state.target,
		behind: (version) => state.hostVersion !== version,
		busy: async () => state.busy,
		restart: async (version) => {
			state.restarts++
			if (state.startsOnNew && state.skipped === 0) state.hostVersion = version
			return { skipped: state.skipped }
		},
		gaveUp: () => over.gaveUp === true,
		wentBack: (version) => state.said.push(version),
	})
	return { state, switcher }
}

describe('switching to a newly installed engine', () => {
	it('waits while anything is running, however many looks', async () => {
		const { state, switcher } = setup()
		state.busy = true
		for (let i = 0; i < 5; i++) expect(await switcher.consider()).toBe('waiting')
		expect(state.restarts).toBe(0)
	})

	it('switches after the turn ends, and only once', async () => {
		const { state, switcher } = setup()
		state.busy = true
		expect(await switcher.consider()).toBe('waiting')
		state.busy = false
		expect(await switcher.consider()).toBe('switched')
		expect(await switcher.consider()).toBe('nothing')
		expect(state.restarts).toBe(1)
	})

	it('does nothing when the hosts already run the installed engine or engines do not change', async () => {
		const { state, switcher } = setup()
		state.hostVersion = '70.2.2'
		expect(await switcher.consider()).toBe('nothing')
		state.target = undefined
		expect(await switcher.consider()).toBe('nothing')
		expect(state.restarts).toBe(0)
	})

	it('goes back and says so once when the new engine does not start', async () => {
		const { state, switcher } = setup({ gaveUp: true })
		state.startsOnNew = false
		expect(await switcher.consider()).toBe('went-back')
		expect(await switcher.consider()).toBe('nothing')
		expect(state.said).toEqual(['70.2.2'])
		expect(state.restarts).toBe(1)
	})

	it('does not count a busy project as a failed try', async () => {
		const { state, switcher } = setup()
		state.skipped = 1
		for (let i = 0; i < 5; i++) expect(await switcher.consider()).toBe('waiting')
		state.skipped = 0
		expect(await switcher.consider()).toBe('switched')
		expect(state.said).toEqual([])
	})

	it('"use it now" switches without waiting for idle', async () => {
		const { state, switcher } = setup()
		state.busy = true
		expect(await switcher.now()).toBe('switched')
		expect(state.restarts).toBe(1)
	})

	it('joins a look that is already running', async () => {
		const { state, switcher } = setup()
		const first = switcher.consider()
		const second = switcher.consider()
		expect(second).toBe(first)
		await first
		expect(state.restarts).toBe(1)
	})
})

describe('a scheduled run or a Pal turn on the app-wide engine', () => {
	it('holds the switch while the run is in progress, then switches once it ended', async () => {
		const { state, switcher } = setup()
		// The scheduled run is read from the engine on every look, the way the app does.
		let scheduledRunning = true
		state.busy = false
		const held = new EngineSwitcher({
			target: () => state.target,
			behind: (version) => state.hostVersion !== version,
			busy: async () => scheduledRunning,
			restart: async (version) => {
				state.restarts++
				state.hostVersion = version
				return { skipped: 0 }
			},
			gaveUp: () => false,
			wentBack: () => undefined,
		})
		expect(await held.consider()).toBe('waiting')
		expect(await held.consider()).toBe('waiting')
		expect(state.restarts).toBe(0)
		scheduledRunning = false
		expect(await held.consider()).toBe('switched')
		expect(state.restarts).toBe(1)
		expect(switcher).toBeDefined()
	})
})
