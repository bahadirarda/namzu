import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	ASK_END_OLD_FLAG,
	type EndOldDeps,
	type RefusedLaunchDeps,
	answeredSince,
	askAboutOldInstance,
	clearClosing,
	closingInstanceFile,
	closingWorkMs,
	findOwnAppProcesses,
	handleRefusedLaunch,
	instanceClosing,
	noteClosing,
	noteSecondLaunchAnswered,
	secondLaunchAnsweredFile,
	startAgainAfterExit,
	waitForClosing,
} from './single-instance.js'

/** A launch on a made-up clock; `...At` says when something happens in the other instance. */
function world(
	over: Partial<RefusedLaunchDeps> & {
		answerAt?: number
		endAt?: number
		closing?: RefusedLaunchDeps['closing']
	} = {},
) {
	let clock = 1000
	const calls: string[] = []
	const { answerAt, endAt, ...given } = over
	const deps: RefusedLaunchDeps = {
		record: (event) => calls.push(`record:${event}`),
		now: () => clock,
		sleep: async (ms) => {
			clock += ms
		},
		answered: () => answerAt !== undefined && clock >= answerAt,
		closing: () => false,
		takeLock: () => endAt !== undefined && clock >= endAt,
		startAgain: (what) => calls.push(`start:${what}`),
		exit: (code) => calls.push(`exit:${code}`),
		waitMs: 5000,
		...given,
	}
	return { deps, calls, time: () => clock }
}

describe('a launch whose single-instance lock was refused', () => {
	it('counts an answer written before the refused launch took a time of its own', async () => {
		// The running instance answered at 990, ten milliseconds before the clock first read 1000.
		const { deps, calls } = world({ launchedAt: 900, answered: (since) => since <= 990 })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual(['record:second_launch_refused', 'exit:0'])
	})

	it('records the refusal, then exits once the running instance answers', async () => {
		const { deps, calls } = world({ answerAt: 2000 })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual(['record:second_launch_refused', 'exit:0'])
	})

	it('starts the app anew when the old instance ends without a word', async () => {
		const { deps, calls, time } = world({ endAt: 2400 })
		await handleRefusedLaunch(deps)
		expect(calls).toEqual(['record:second_launch_refused', 'start:app', 'exit:0'])
		expect(time()).toBeLessThanOrEqual(2400 + 1000)
	})

	it('waits as long as the old instance says it is quitting, and does not ask for the lock meanwhile', async () => {
		const asked: number[] = []
		const made = world({
			closing: () => made.time() < 21_000,
			takeLock: () => {
				asked.push(made.time())
				return true
			},
		})
		await handleRefusedLaunch(made.deps)
		expect(made.calls).toEqual(['record:second_launch_refused', 'start:app', 'exit:0'])
		expect(asked).toEqual([21_000])
	})

	it('gives way when the quit was declined and the old instance answers after all', async () => {
		const made = world({ closing: () => made.time() < 9000, answerAt: 9100 })
		await handleRefusedLaunch(made.deps)
		expect(made.calls).toEqual(['record:second_launch_refused', 'exit:0'])
	})

	it('hands the question to a launch that can show it when nobody answers', async () => {
		const { deps, calls, time } = world()
		await handleRefusedLaunch(deps)
		expect(calls).toEqual([
			'record:second_launch_refused',
			'record:second_launch_unanswered',
			'start:question',
			'exit:0',
		])
		expect(time()).toBe(6000)
	})

	it('asks once an instance that said it is quitting has said nothing for the same while', async () => {
		const made = world({ closing: () => made.time() < 4000 })
		await handleRefusedLaunch(made.deps)
		expect(made.calls.slice(-2)).toEqual(['start:question', 'exit:0'])
		expect(made.time()).toBe(4000 + 5000)
	})

	it('waits its full time after a request that a busy instance kept waiting', async () => {
		// Asked at 1000, refused at 7800: the instance was still starting, and answers a moment later.
		const made = world({ launchedAt: 1000, answerAt: 7820 })
		await made.deps.sleep(6800)
		await handleRefusedLaunch(made.deps)
		expect(made.calls).toEqual(['record:second_launch_refused', 'exit:0'])
	})

	it('looks for the answer also when its last request was kept waiting', async () => {
		const made = world({
			answerAt: 11_820,
			takeLock: () => {
				if (made.time() >= 5000 && made.time() < 11_800) void made.deps.sleep(6800)
				return false
			},
		})
		await handleRefusedLaunch(made.deps)
		expect(made.calls).toEqual(['record:second_launch_refused', 'exit:0'])
	})

	it('asks for the lock once a second: each time tells the running instance again', async () => {
		const asked: number[] = []
		const made = world({
			answerAt: 4100,
			takeLock: () => {
				asked.push(made.time())
				return false
			},
		})
		await handleRefusedLaunch(made.deps)
		expect(asked).toEqual([2000, 3000, 4000])
	})
})

describe('the launch that asks about an old instance', () => {
	function question(over: Partial<EndOldDeps> & { accept?: boolean } = {}) {
		const calls: string[] = []
		const { accept = false, ...given } = over
		const deps: EndOldDeps = {
			record: (event) => calls.push(`record:${event}`),
			// The question's own limit passes at once, everything else waits for nothing.
			sleep: async () => undefined,
			askEndOld: async () => accept,
			findOthers: async () => [11, 12],
			kill: async (pid) => {
				calls.push(`kill:${pid}`)
			},
			takeLock: () => false,
			startAgain: () => calls.push('start'),
			exit: (code) => calls.push(`exit:${code}`),
			...given,
		}
		return { deps, calls }
	}

	it('is known to the entry by the same flag', () => {
		const entry = readFileSync(new URL('./bootstrap.ts', import.meta.url), 'utf8')
		expect(entry).toContain(`'${ASK_END_OLD_FLAG}'`)
	})

	it('exits on Cancel and ends nothing', async () => {
		const { deps, calls } = question()
		await askAboutOldInstance(deps)
		expect(calls).toEqual(['exit:0'])
	})

	it('never waits on its question for good: unanswered, it exits and ends nothing', async () => {
		const { deps, calls } = question({ askEndOld: () => new Promise<boolean>(() => undefined) })
		await askAboutOldInstance(deps)
		expect(calls).toEqual(['exit:0'])
	})

	it('ends the other processes only after the person clicks, then starts again', async () => {
		const { deps, calls } = question({ accept: true })
		await askAboutOldInstance(deps)
		expect(calls).toEqual(['kill:11', 'kill:12', 'record:old_instance_ended', 'start', 'exit:0'])
	})

	it('does not start into the same lock when there was nothing to end', async () => {
		const { deps, calls } = question({ accept: true, findOthers: async () => [] })
		await askAboutOldInstance(deps)
		expect(calls).toEqual(['exit:0'])
	})

	it('starts when the old instance ended by itself while the question was open', async () => {
		const { deps, calls } = question({
			accept: true,
			findOthers: async () => [],
			takeLock: () => true,
		})
		await askAboutOldInstance(deps)
		expect(calls).toEqual(['start', 'exit:0'])
	})
})

describe('a launch right after a quit', () => {
	const folder = () => mkdtempSync(join(tmpdir(), 'namzu-closing-'))
	const running = () => true
	const write = (dir: string, word: unknown) =>
		writeFileSync(join(dir, closingInstanceFile), JSON.stringify(word))

	it('waits for the process that is quitting, until it has ended', async () => {
		let clock = 0
		const waited = await waitForClosing({
			closing: () => clock < 1200,
			now: () => clock,
			sleep: async (ms) => {
				clock += ms
			},
		})
		expect(waited).toBe(1200)
	})

	it('does not wait when nothing is quitting', async () => {
		const sleep = () => Promise.reject(new Error('waited'))
		expect(await waitForClosing({ closing: () => false, now: () => 0, sleep })).toBeUndefined()
	})

	it('reads what the quitting instance wrote while its process runs', () => {
		const dir = folder()
		expect(instanceClosing(dir, 1000, running)).toBe(false)
		write(dir, { pid: process.pid + 1, until: 5000 })
		expect(instanceClosing(dir, 1000, running)).toBe(true)
		expect(instanceClosing(dir, 1000, () => false)).toBe(false)
		expect(instanceClosing(dir, 5000, running)).toBe(false)
	})

	it('never waits for itself, for a time of another clock or for a file it cannot read', () => {
		const dir = folder()
		// What this process wrote: a later launch that got the same number is not the old one.
		noteClosing(dir, 5000, 1000)
		expect(JSON.parse(readFileSync(join(dir, closingInstanceFile), 'utf8'))).toEqual({
			pid: process.pid,
			until: 6000,
		})
		expect(instanceClosing(dir, 1000, running)).toBe(false)
		write(dir, { pid: process.pid + 1, until: 1000 + closingWorkMs + 1 })
		expect(instanceClosing(dir, 1000, running)).toBe(false)
		writeFileSync(join(dir, closingInstanceFile), '{"pid":')
		expect(instanceClosing(dir, 1000, running)).toBe(false)
	})

	it('takes the word back when the quit did not happen, and never throws', () => {
		const dir = folder()
		noteClosing(dir, 5000)
		clearClosing(dir)
		expect(existsSync(join(dir, closingInstanceFile))).toBe(false)
		clearClosing(dir)
		noteClosing(join(dir, 'not-there'), 5000)
	})
})

describe('the start that goes on once this process has ended', () => {
	const again = (platform: NodeJS.Platform, args: string[]) => {
		const userData = mkdtempSync(join(tmpdir(), 'namzu-again-'))
		const calls: string[] = []
		startAgainAfterExit(args, {
			platform,
			userData,
			relaunch: (given) => calls.push(`relaunch ${given.join(' ')}`),
			start: (given) => calls.push(`start ${given.join(' ')}`),
		})
		return { calls, userData }
	}

	it('is made from here on Linux and waits for this process', () => {
		const { calls, userData } = again('linux', ['app', 'given.nzx'])
		expect(calls).toEqual(['start app given.nzx'])
		const word = JSON.parse(readFileSync(join(userData, closingInstanceFile), 'utf8'))
		expect(word.pid).toBe(process.pid)
		// Seen from the new start, which has another number, this process is still there.
		writeFileSync(join(userData, closingInstanceFile), JSON.stringify({ ...word, pid: 1 }))
		expect(instanceClosing(userData, Date.now(), () => true)).toBe(true)
	})

	it('waits for nobody when it only asks about an old instance', () => {
		const { calls, userData } = again('linux', ['app', ASK_END_OLD_FLAG])
		expect(calls).toEqual([`start app ${ASK_END_OLD_FLAG}`])
		expect(existsSync(join(userData, closingInstanceFile))).toBe(false)
	})

	it.each(['darwin', 'win32'] as const)('is left to the runtime on %s', (platform) => {
		const { calls, userData } = again(platform, ['app'])
		expect(calls).toEqual(['relaunch app'])
		expect(existsSync(join(userData, closingInstanceFile))).toBe(false)
	})
})

describe('the processes of this app', () => {
	it('never searches for processes to end in an unpackaged run or as root', async () => {
		const base = { execPath: '/x/electron', ownPids: [1], userName: 'u' }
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
