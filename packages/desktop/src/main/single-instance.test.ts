import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	type RefusedLaunchDeps,
	answeredSince,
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
