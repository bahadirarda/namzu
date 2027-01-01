import { spawn } from 'node:child_process'
import { SESSION_CHILD_ENV } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import {
	ancestorsOf,
	defaultParentPid,
	processStartedBySession,
	runsInsideSession,
	runsUnderAny,
} from './process-ancestry.js'

/** A child that stays until its standard input closes, so its environment can be read without a clock. */
function waiting(env: NodeJS.ProcessEnv) {
	const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], {
		env,
		stdio: ['pipe', 'ignore', 'ignore'],
	})
	return { pid: child.pid as number, stop: () => child.stdin?.end() }
}

describe('process ancestry', () => {
	it('reads this process parent from the operating system', () => {
		if (process.platform === 'win32') return
		expect(defaultParentPid(process.pid)).toBe(process.ppid)
		expect(ancestorsOf(process.pid)[0]).toBe(process.ppid)
	})
	it('walks a chain nearest first, stops at a loop, and finds a session above', () => {
		const parents = new Map([
			[10, 20],
			[20, 30],
			[30, 20],
		])
		expect(ancestorsOf(10, (pid) => parents.get(pid))).toEqual([20, 30])
		expect(runsUnderAny(10, new Set([30]), (pid) => parents.get(pid))).toBe(true)
		expect(runsUnderAny(10, new Set([10]), (pid) => parents.get(pid))).toBe(false)
	})
})

describe("a process's starting environment", () => {
	it.runIf(process.platform === 'linux')(
		'tells a process a session started from one a person started, and misses one that cleared it',
		() => {
			const marked = waiting({ PATH: process.env.PATH, [SESSION_CHILD_ENV]: '1' })
			const cleared = waiting({ PATH: process.env.PATH })
			try {
				expect(processStartedBySession(marked.pid)).toBe(true)
				expect(processStartedBySession(cleared.pid)).toBe(false)
			} finally {
				marked.stop()
				cleared.stop()
			}
		},
	)

	it('says no for a process that cannot be read', () => {
		expect(processStartedBySession(2147483000)).toBe(false)
	})
})

describe('a session cannot talk its way out of the marker', () => {
	it('stays inside with a TMUX variable and a tmux that reports the marker as global', () => {
		expect(
			runsInsideSession({ NAMZU_STARTED_BY_SESSION: '1', TMUX: '/tmp/tmux-1000/default,1,0' }, 1),
		).toBe(true)
		expect(runsInsideSession({ TMUX: 'x' }, 1)).toBe(false)
	})
})

describe('where the processes above are looked up', () => {
	it.each(['darwin', 'win32'] as const)('asks for no parent on %s', (platform) => {
		const parentOf = vi.fn(() => 4242)
		expect(runsInsideSession({}, 10, { platform, parentOf })).toBe(false)
		expect(parentOf).not.toHaveBeenCalled()
	})

	it('walks them on linux', () => {
		const parentOf = vi.fn((pid: number) => (pid === 10 ? 2147483000 : undefined))
		expect(runsInsideSession({}, 10, { platform: 'linux', parentOf })).toBe(false)
		expect(parentOf.mock.calls.map(([pid]) => pid)).toEqual([10, 2147483000])
	})

	it.each(['darwin', 'win32', 'linux'] as const)(
		'refuses on %s when its own environment has the marker',
		(platform) => {
			const parentOf = vi.fn(() => undefined)
			expect(runsInsideSession({ [SESSION_CHILD_ENV]: '1' }, 10, { platform, parentOf })).toBe(true)
			expect(parentOf).not.toHaveBeenCalled()
		},
	)
})
