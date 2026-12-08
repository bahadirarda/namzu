import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	clearUpdateAttempt,
	compareVersions,
	countSessions,
	judgeUpdateAttempt,
	readUpdateAttempt,
	snapshotStateFiles,
	sweepSurvivors,
	updateAttemptFile,
	writeUpdateAttempt,
} from './update-attempt.js'

let dir: string
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'namzu-update-attempt-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('the attempt marker', () => {
	it('is written, read back and cleared', () => {
		expect(writeUpdateAttempt(dir, { from: '0.8.19', to: '0.8.23', at: 5, sessions: 7 })).toBe(true)
		expect(readUpdateAttempt(dir)).toEqual({ from: '0.8.19', to: '0.8.23', at: 5, sessions: 7 })
		clearUpdateAttempt(dir)
		expect(readUpdateAttempt(dir)).toBeUndefined()
	})

	it('reads a damaged or foreign file as no record', () => {
		writeFileSync(join(dir, updateAttemptFile), '{not json')
		expect(readUpdateAttempt(dir)).toBeUndefined()
		writeFileSync(join(dir, updateAttemptFile), JSON.stringify({ from: 1 }))
		expect(readUpdateAttempt(dir)).toBeUndefined()
	})

	it('judges the outcome by the version that is running', () => {
		const attempt = { from: '0.8.19', to: '0.8.23', at: 1 }
		expect(judgeUpdateAttempt(undefined, '0.8.19')).toBe('none')
		expect(judgeUpdateAttempt(attempt, '0.8.19', 2)).toBe('failed')
		expect(judgeUpdateAttempt(attempt, '0.8.23')).toBe('done')
		expect(judgeUpdateAttempt(attempt, '0.9.0')).toBe('done')
		expect(compareVersions('0.8.9', '0.8.10')).toBeLessThan(0)
	})
})

describe('the attempt marker over time', () => {
	const day = 24 * 60 * 60 * 1000

	it('tells a failure from the last day, and clears an older one instead of telling it at every start', () => {
		const attempt = { from: '0.8.74', to: '0.8.77', at: 1_000 }
		expect(judgeUpdateAttempt(attempt, '0.8.74', 1_000 + day)).toBe('failed')
		expect(judgeUpdateAttempt(attempt, '0.8.74', 1_000 + day + 1)).toBe('stale')
		// A version that reached the target is done however old the record is.
		expect(judgeUpdateAttempt(attempt, '0.8.77', 1_000 + 9 * day)).toBe('done')
	})

	it('keeps who held the switch, a number and a role each, and drops anything else', () => {
		writeUpdateAttempt(dir, {
			from: '0.8.74',
			to: '0.8.77',
			at: 5,
			holders: [{ pid: 7264, role: 'service' }],
		})
		expect(readUpdateAttempt(dir)?.holders).toEqual([{ pid: 7264, role: 'service' }])
		writeFileSync(
			join(dir, updateAttemptFile),
			JSON.stringify({
				from: 'a',
				to: 'b',
				at: 1,
				holders: [
					{ pid: 'x', role: 'service' },
					{ pid: 4, role: 'other' },
					{ pid: 9, role: 'app', cmd: 'secret' },
				],
			}),
		)
		expect(readUpdateAttempt(dir)?.holders).toEqual([{ pid: 9, role: 'app' }])
	})
})

describe('the state snapshot', () => {
	it('counts conversations without reading them', () => {
		mkdirSync(join(dir, 'projects', 'a', 's1'), { recursive: true })
		mkdirSync(join(dir, 'projects', 'a', 's2'), { recursive: true })
		mkdirSync(join(dir, 'projects', 'b', 's3'), { recursive: true })
		writeFileSync(join(dir, 'projects', 'b', 'notes.txt'), 'x')
		expect(countSessions(dir)).toBe(3)
		expect(countSessions(join(dir, 'missing'))).toBe(0)
	})

	it('copies the small files and leaves the originals where they are', () => {
		const original = join(dir, 'terminal-tabs.json')
		writeFileSync(original, '[]')
		const copied = snapshotStateFiles([original, join(dir, 'absent.json')], join(dir, 'snap'))
		expect(copied).toBe(1)
		expect(readFileSync(join(dir, 'snap', 'terminal-tabs.json'), 'utf8')).toBe('[]')
		expect(existsSync(original)).toBe(true)
	})
})

describe('helpers that outlive the shutdown', () => {
	it('waits for them to exit by themselves and ends none of them', async () => {
		let alive = [{ pid: 4, name: 'namzu-engine.exe' }]
		const killed: number[] = []
		const result = await sweepSurvivors({
			list: async () => alive,
			kill: async (pid) => void killed.push(pid),
			sleep: async () => {
				alive = []
			},
		})
		expect(result).toEqual({ survivors: [], killed: [] })
		expect(killed).toEqual([])
	})

	it('ends what is still there after the grace period and names it', async () => {
		const alive = [
			{ pid: 4, name: 'namzu-engine.exe' },
			{ pid: 9, name: 'pal-helper.exe' },
		]
		const killed: number[] = []
		let slept = 0
		const result = await sweepSurvivors({
			list: async () => alive,
			kill: async (pid) => void killed.push(pid),
			sleep: async (ms) => {
				slept += ms
			},
			graceMs: 1000,
			pollMs: 250,
		})
		expect(slept).toBe(1000)
		expect(killed).toEqual([4, 9])
		expect(result.survivors).toEqual(['namzu-engine.exe', 'pal-helper.exe'])
		expect(result.killed).toEqual(['namzu-engine.exe', 'pal-helper.exe'])
	})

	it('names a survivor that could not be ended without throwing', async () => {
		const result = await sweepSurvivors({
			list: async () => [{ pid: 4, name: 'locked.exe' }],
			kill: async () => {
				throw new Error('access denied')
			},
			sleep: async () => {},
			graceMs: 0,
		})
		expect(result).toEqual({ survivors: ['locked.exe'], killed: [] })
	})
})
