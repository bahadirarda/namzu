import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	type RefusedLaunchDeps,
	answeredSince,
	findOwnAppProcesses,
	handleRefusedLaunch,
	noteSecondLaunchAnswered,
	secondLaunchAnsweredFile,
} from './single-instance.js'

function world(over: Partial<RefusedLaunchDeps> & { answerAt?: number; accept?: boolean } = {}) {
	let clock = 1000
	const calls: string[] = []
	const deps: RefusedLaunchDeps = {
		userData: '/u',
		record: (event) => calls.push(`record:${event}`),
		now: () => clock,
		sleep: async (ms) => {
			clock += ms
		},
		answered: () => over.answerAt !== undefined && clock >= over.answerAt,
		askEndOld: async () => {
			calls.push('ask')
			return over.accept ?? false
		},
		findOthers: async () => [11, 12],
		kill: async (pid) => {
			calls.push(`kill:${pid}`)
		},
		relaunch: () => calls.push('relaunch'),
		exit: (code) => calls.push(`exit:${code}`),
		waitMs: 5000,
		...over,
	}
	return { deps, calls }
}

describe('a launch whose single-instance lock was refused', () => {
	it('counts an answer written before the refused launch took a time of its own', async () => {
		// The running instance answered at 990, ten milliseconds before the clock first read 1000.
		const { deps, calls } = world({ launchedAt: 900, answered: (since) => since <= 990 })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual(['record:second_launch_refused', 'exit:0'])
	})

	it('never waits on its question for good: unanswered, it exits and ends nothing', async () => {
		const { deps, calls } = world({ askEndOld: () => new Promise<boolean>(() => undefined) })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual([
			'record:second_launch_refused',
			'record:second_launch_unanswered',
			'exit:0',
		])
	})

	it('records the refusal, then exits once the running instance answers', async () => {
		const { deps, calls } = world({ answerAt: 2000 })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual(['record:second_launch_refused', 'exit:0'])
	})

	it('offers to end the old instance when nobody answers, and exits on Cancel', async () => {
		const { deps, calls } = world({ accept: false })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual([
			'record:second_launch_refused',
			'record:second_launch_unanswered',
			'ask',
			'exit:0',
		])
	})

	it('ends the other processes only after the person clicks, then starts again', async () => {
		const { deps, calls } = world({ accept: true })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual([
			'record:second_launch_refused',
			'record:second_launch_unanswered',
			'ask',
			'kill:11',
			'kill:12',
			'record:old_instance_ended',
			'relaunch',
			'exit:0',
		])
	})

	it('does not relaunch into the same lock when there was nothing to end', async () => {
		const { deps, calls } = world({ accept: true, findOthers: async () => [] })
		await handleRefusedLaunch(deps)
		expect(calls.at(-1)).toBe('exit:0')
		expect(calls).not.toContain('relaunch')
	})

	it('never searches for processes to end in an unpackaged run or as root', async () => {
		const base = { execPath: '/x/electron', ownPid: 1, userName: 'u' }
		expect(
			await findOwnAppProcesses({ ...base, platform: 'linux', uid: 1000, packaged: false }),
		).toEqual([])
		expect(
			await findOwnAppProcesses({ ...base, platform: 'linux', uid: 0, packaged: true }),
		).toEqual([])
		expect(await findOwnAppProcesses({ ...base, platform: 'win32', packaged: true })).toEqual([])
	})

	it('answer marker: written by the running instance, read as newer than the launch', () => {
		const dir = mkdtempSync(join(tmpdir(), 'namzu-single-'))
		expect(answeredSince(dir, 0)).toBe(false)
		noteSecondLaunchAnswered(dir, 5)
		expect(answeredSince(dir, Date.now() - 60_000)).toBe(true)
		const old = new Date(Date.now() - 3_600_000)
		utimesSync(join(dir, secondLaunchAnsweredFile), old, old)
		expect(answeredSince(dir, Date.now() - 60_000)).toBe(false)
		writeFileSync(join(dir, 'x'), '')
	})
})
