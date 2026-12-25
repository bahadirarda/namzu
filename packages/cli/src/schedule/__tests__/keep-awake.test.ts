/**
 * Holding off idle sleep while a scheduled run works. The programs that hold it are stood in for:
 * no test keeps this computer awake.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keepAwake, keepAwakeChoice } from '../fire/keep-awake.js'

const child = vi.hoisted(() => ({
	pid: 4321 as number | undefined,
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
	child.pid = 4321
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

	it('kills nothing when the program could not be started', () => {
		// As a failed start leaves it: no process id, and a `kill` that would reach the whole group.
		child.pid = undefined
		keepAwake({ enabled: true, onBattery: true }, {}, 'linux').release()
		expect(spawn).toHaveBeenCalledTimes(1)
		expect(child.kill).not.toHaveBeenCalled()
	})

	it('runs on when starting the program is refused outright', () => {
		for (const platform of ['darwin', 'linux'] as const) {
			spawn.mockImplementationOnce(() => {
				throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' })
			})
			expect(() =>
				keepAwake({ enabled: true, onBattery: true }, {}, platform).release(),
			).not.toThrow()
		}
		expect(spawn).toHaveBeenCalledTimes(2)
		expect(child.kill).not.toHaveBeenCalled()
	})

	it('starts nothing when switched off, on Windows or inside WSL', () => {
		keepAwake({ enabled: false, onBattery: true }, {}, 'darwin')
		keepAwake({ enabled: true, onBattery: true }, {}, 'win32')
		keepAwake({ enabled: true, onBattery: true }, { WSL_DISTRO_NAME: 'fixture' }, 'linux')
		expect(spawn).not.toHaveBeenCalled()
	})
})
