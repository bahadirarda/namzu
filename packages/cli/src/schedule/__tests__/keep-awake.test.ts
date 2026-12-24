/**
 * Holding off idle sleep while a scheduled run works. The programs that hold it are stood in for:
 * no test keeps this computer awake.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keepAwake, keepAwakeChoice } from '../fire/keep-awake.js'

const child = vi.hoisted(() => ({
	on: vi.fn(),
	unref: vi.fn(),
	kill: vi.fn(),
	stdin: { on: vi.fn(), end: vi.fn(), unref: vi.fn() },
}))
const spawn = vi.hoisted(() => vi.fn(() => child))
vi.mock('node:child_process', async (actual) => ({
	...(await actual<typeof import('node:child_process')>()),
	spawn,
}))

beforeEach(() => {
	vi.clearAllMocks()
})

describe('keeping the computer awake for a scheduled run', () => {
	it('is on, on battery too, unless the settings say otherwise', () => {
		expect(keepAwakeChoice({})).toEqual({ enabled: true, onBattery: true })
		expect(keepAwakeChoice({ keepAwake: { scheduledRuns: false, onBattery: false } })).toEqual({
			enabled: false,
			onBattery: false,
		})
	})

	it('holds a Mac for as long as the run’s own process lives, and lets go on release', () => {
		const hold = keepAwake({ enabled: true, onBattery: true }, {}, 'darwin')
		keepAwake({ enabled: true, onBattery: false }, {}, 'darwin')
		expect(spawn.mock.calls.map((call) => call.slice(0, 2))).toEqual([
			['/usr/bin/caffeinate', ['-i', '-w', String(process.pid)]],
			// `-s` holds on mains power only.
			['/usr/bin/caffeinate', ['-s', '-w', String(process.pid)]],
		])
		expect(child.kill).not.toHaveBeenCalled()
		hold.release()
		expect(child.kill).toHaveBeenCalledTimes(1)
	})

	it('starts nothing when switched off, on Windows or inside WSL', () => {
		keepAwake({ enabled: false, onBattery: true }, {}, 'darwin')
		keepAwake({ enabled: true, onBattery: true }, {}, 'win32')
		keepAwake({ enabled: true, onBattery: true }, { WSL_DISTRO_NAME: 'fixture' }, 'linux')
		expect(spawn).not.toHaveBeenCalled()
	})
})
