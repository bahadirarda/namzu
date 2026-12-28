/**
 * What a killed Namzu left running is ended only where all that was noted still holds. The rules are
 * driven with stand-in probes; one case ends a real server of the test's own, and reads no other
 * process.
 */

import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	NOTES_FOLDER,
	type NoteProbes,
	type ProcessRow,
	createServerNotes,
	createSystemProbes,
	endLeftServers,
	parseRows,
} from './leftovers.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-leftovers-'))
})
afterEach(() => removeTempDir(home))

const NOW = 1_000_000_000_000
const notes = () => readdirSync(join(home, NOTES_FOLDER))

/** A machine with these processes: what is signalled goes, unless it is told to hold on. */
function machine(rows: ProcessRow[], holdsOn = false) {
	const signals: [number, string][] = []
	let unread = false
	const probes: NoteProbes = {
		members: async (group) => rows.filter((row) => row.group === group).map((row) => row.pid),
		rows: async (pids) => (unread ? undefined : rows.filter((row) => pids.includes(row.pid))),
		alive: (pid) => rows.some((row) => row.pid === pid),
		signal(group, signal) {
			signals.push([group, signal])
			if (holdsOn && signal === 'SIGTERM') return
			for (const row of [...rows]) if (row.group === group) rows.splice(rows.indexOf(row), 1)
		},
		sleep: async () => {},
	}
	return {
		probes,
		signals,
		rows,
		unread: () => {
			unread = true
		},
	}
}

const row = (pid: number, group: number, start: string): ProcessRow => ({ pid, group, start })

/** Writes what a Namzu with pid 10 would have noted of a server in group 20. */
function noted(over: { savedAt?: number; ownerStart?: string } = {}) {
	mkdirSync(join(home, NOTES_FOLDER), { recursive: true })
	writeFileSync(
		join(home, NOTES_FOLDER, '10-a.json'),
		JSON.stringify({
			savedAt: over.savedAt ?? NOW,
			owner: { pid: 10, start: over.ownerStart ?? 'mon' },
			servers: [
				{
					group: 20,
					processes: [
						{ pid: 20, start: 'tue' },
						{ pid: 21, start: 'wed' },
					],
				},
			],
		}),
	)
}

const sweep = (probes: NoteProbes) =>
	endLeftServers({ home, probes, platform: 'linux', now: NOW + 1_000, uptimeSeconds: 3600 })

describe('ending what a killed Namzu left', () => {
	it('ends a noted group once its Namzu is gone, and makes it where asking is not enough', async () => {
		noted()
		// The leader is gone; a child noted with it still runs, in the same group.
		const here = machine([row(21, 20, 'wed'), row(30, 30, 'thu')], true)
		expect(await sweep(here.probes)).toEqual([20])
		expect(here.signals).toEqual([
			[20, 'SIGTERM'],
			[20, 'SIGKILL'],
		])
		expect(here.rows.map((each) => each.pid)).toEqual([30])
		expect(notes()).toEqual([])
	})

	it('leaves a running Namzu’s servers alone, and takes a reused number for a gone one', async () => {
		noted()
		const running = machine([row(10, 1, 'mon'), row(20, 20, 'tue')])
		expect(await sweep(running.probes)).toEqual([])
		expect(running.signals).toEqual([])
		expect(notes()).toEqual(['10-a.json'])

		const reused = machine([row(10, 1, 'fri'), row(20, 20, 'tue')])
		expect(await sweep(reused.probes)).toEqual([20])
	})

	it('leaves a different program with the same number, and one in another group', async () => {
		for (const other of [row(20, 20, 'later'), row(20, 99, 'tue')]) {
			noted()
			const here = machine([other])
			expect(await sweep(here.probes)).toEqual([])
			expect(here.signals).toEqual([])
			expect(notes()).toEqual([])
		}
	})

	it('ends nothing where a fact cannot be read, and keeps the note for another time', async () => {
		noted()
		const here = machine([row(20, 20, 'tue')])
		here.unread()
		expect(await sweep(here.probes)).toEqual([])
		expect(here.signals).toEqual([])
		expect(notes()).toEqual(['10-a.json'])
	})

	it('drops a note from before the computer started, and one it cannot make sense of', async () => {
		noted({ savedAt: NOW - 7_200_000 })
		writeFileSync(join(home, NOTES_FOLDER, '11-b.json'), '{"owner":')
		const here = machine([row(20, 20, 'tue')])
		expect(await sweep(here.probes)).toEqual([])
		expect(here.signals).toEqual([])
		expect(notes()).toEqual([])
	})

	it('reads the system’s table as numbers, groups and start times', () => {
		expect(
			parseRows('  20    20 Mon Dec 28 04:00:00 2026\n 21 20 Mon Dec 28 04:00:01 2026  \n\n'),
		).toEqual([
			{ pid: 20, group: 20, start: 'Mon Dec 28 04:00:00 2026' },
			{ pid: 21, group: 20, start: 'Mon Dec 28 04:00:01 2026' },
		])
	})
})

describe('noting the servers that run', () => {
	const probesOf = () => machine([row(10, 1, 'mon'), row(20, 20, 'tue'), row(21, 20, 'wed')])
	const writer = (probes: NoteProbes) =>
		createServerNotes({ home, probes, platform: 'linux', pid: 10, now: () => NOW })

	it('writes the group’s processes with their start times, and nothing once all have ended', async () => {
		const here = probesOf()
		const served = writer(here.probes)
		served.running(20)
		await served.settled()
		const [name] = notes()
		expect(JSON.parse(readFileSync(join(home, NOTES_FOLDER, name as string), 'utf8'))).toEqual({
			savedAt: NOW,
			owner: { pid: 10, start: 'mon' },
			servers: [
				{
					group: 20,
					processes: [
						{ pid: 20, start: 'tue' },
						{ pid: 21, start: 'wed' },
					],
				},
			],
		})
		served.ended(20)
		await served.settled()
		expect(notes()).toEqual([])
	})

	it('notes nothing on Windows, which has no such group', async () => {
		const served = createServerNotes({
			home,
			probes: probesOf().probes,
			platform: 'win32',
			pid: 10,
		})
		served.running(20)
		await served.settled()
		expect(() => notes()).toThrow()
	})
})

describe('a clock stepped while Linux runs', () => {
	it('ends nothing of a Namzu that still runs, whatever the system table then says', async () => {
		// The table as `ps` tells it: the start times are worked out from the clock.
		let day = 'Mon Dec 28'
		const probes = createSystemProbes({
			platform: 'linux',
			ask: async (program, args) => {
				if (program === 'pgrep') return '20\n'
				const pids = String(args.at(-1)).split(',')
				return pids.map((pid) => `${pid} ${pid === '10' ? 1 : 20} ${day} 04:00:00 2026`).join('\n')
			},
			startTicks: (pid) => `${pid}00`,
		})
		const signals: string[] = []
		const here: NoteProbes = {
			...probes,
			alive: () => true,
			signal: (_group, signal) => void signals.push(signal),
			sleep: async () => {},
		}
		const served = createServerNotes({
			home,
			probes: here,
			platform: 'linux',
			pid: 10,
			now: () => NOW,
		})
		served.running(20)
		await served.settled()
		// The clock is stepped, and the server is noted again as its group grows.
		day = 'Tue Dec 29'
		served.running(20)
		await served.settled()

		expect(await sweep(here)).toEqual([])
		expect(signals).toEqual([])
		expect(notes()).toHaveLength(1)
	})
})

describe.skipIf(process.platform === 'win32')('a real server left by a killed process', () => {
	const children: ChildProcess[] = []
	afterEach(() => {
		for (const child of children.splice(0)) child.kill('SIGKILL')
	})
	/** A program of this test's own, leading its own group, once it says it is ready. */
	const started = async (code: string) => {
		const child = spawn(process.execPath, ['-e', code], {
			detached: true,
			stdio: ['ignore', 'pipe', 'ignore'],
		})
		children.push(child)
		await once(child.stdout as NonNullable<typeof child.stdout>, 'data')
		return child
	}
	const listen = (port: number) =>
		new Promise<boolean>((resolve) => {
			const server = createServer()
			server.once('error', () => resolve(false))
			server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
		})

	it('is ended and its port freed, only after the one that noted it is gone', async () => {
		const owner = await started("console.log('up'); setInterval(() => {}, 1000)")
		const server = createServer()
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
		const { port } = server.address() as { port: number }
		await new Promise((done) => server.close(done))
		const served = await started(
			`require('http').createServer().listen(${port}, '127.0.0.1', () => console.log('up'))`,
		)
		const written = createServerNotes({ home, pid: owner.pid as number })
		written.running(served.pid as number)
		await written.settled()

		expect(await endLeftServers({ home })).toEqual([])
		expect(await listen(port)).toBe(false)

		const gone = once(owner, 'exit')
		owner.kill('SIGKILL')
		await gone
		const ended = once(served, 'exit')
		expect(await endLeftServers({ home })).toEqual([served.pid])
		await ended
		expect(await listen(port)).toBe(true)
		expect(notes()).toEqual([])
	})
})
