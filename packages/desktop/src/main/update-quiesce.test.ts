import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	type ProcInfo,
	blockedMessage,
	classify,
	clearHandoverNote,
	handoverNoteMs,
	isCountedImage,
	parseProcessTable,
	processTableScript,
	quiesceInstall,
	readBlockedNote,
	restartService,
	writeHandoverNote,
} from './update-quiesce.js'

const root = 'C:\\Users\\Şahin Çelik\\AppData\\Local\\Programs\\Namzu'
const app = `${root}\\app-0.8.74\\Namzu-app.exe`
const launcher = `${root}\\Namzu.exe`
const APP = 100

const proc = (pid: number, parentPid: number, image: string, commandLine = ''): ProcInfo => ({
	pid,
	parentPid,
	image,
	commandLine,
})

describe('what the launcher counts', () => {
	it('counts the app of a version folder of this install and nothing else', () => {
		expect(isCountedImage(root, app)).toBe(true)
		expect(isCountedImage(root, app.toLowerCase())).toBe(true)
		expect(isCountedImage(root, `${root}\\app-0.8.74\\resources\\node\\node.exe`)).toBe(false)
		expect(isCountedImage(root, `${root}\\app-0.8.74\\resources\\Namzu-app.exe`)).toBe(false)
		expect(isCountedImage(root, launcher)).toBe(false)
		expect(isCountedImage(root, 'C:\\Other\\Namzu\\app-0.8.74\\Namzu-app.exe')).toBe(false)
		expect(isCountedImage(root, `${root}2\\app-0.8.74\\Namzu-app.exe`)).toBe(false)
	})
})

describe('who owns what', () => {
	it('owns the service run by this install’s launcher and the descendants of the app, never a stranger', () => {
		const table = [
			proc(APP, 1, app),
			proc(200, APP, 'C:\\Windows\\cmd.exe'),
			proc(201, 200, app, 'engine'),
			proc(300, 4, launcher, '--schedule-daemon'),
			proc(301, 300, app, 'schedule service daemon'),
			proc(400, 4, app, 'a second copy'),
			proc(500, 1, 'C:\\Other\\Namzu\\app-0.8.74\\Namzu-app.exe'),
		]
		const { owned, foreign } = classify(table, root, APP)
		expect(owned).toEqual([
			{ pid: 201, role: 'app' },
			{ pid: 301, role: 'service' },
		])
		expect(foreign).toEqual([{ pid: 400, role: 'app' }])
	})

	it('leaves the live app’s own browser helpers alone: they end with it, ending them would crash its windows', () => {
		const table = [
			proc(APP, 1, app),
			proc(210, APP, app, `"${app}" --type=renderer --lang=tr`),
			proc(211, APP, app, `"${app}" --type=gpu-process`),
			proc(
				212,
				210,
				app,
				`"${app}" --type=utility --utility-sub-type=network.mojom.NetworkService`,
			),
		]
		expect(classify(table, root, APP)).toEqual({ owned: [], foreign: [] })
	})

	it('never lists the app itself', () => {
		expect(classify([proc(APP, 1, app)], root, APP)).toEqual({ owned: [], foreign: [] })
	})

	it('reads a process list line by line and survives a tab in a command line', () => {
		const rows = parseProcessTable(`7264\t4\t${app}\ta\tb\n\nnot a row\n12\t1\t\tx\n`)
		expect(rows).toEqual([{ pid: 7264, parentPid: 4, image: app, commandLine: 'a\tb' }])
	})
})

describe('ending what the app owns, bounded', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	function machine(table: () => ProcInfo[], onKill: (pid: number) => void = () => undefined) {
		const kill = vi.fn(async (pid: number) => onKill(pid))
		const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
		return {
			kill,
			run: () =>
				quiesceInstall({
					root,
					ownPid: APP,
					table: async () => table(),
					kill,
					sleep,
				}),
		}
	}

	it('finds nothing to do and returns at once when only the app runs', async () => {
		const m = machine(() => [proc(APP, 1, app)])
		await expect(m.run()).resolves.toEqual({
			holders: [],
			killed: 0,
			waitedMs: 0,
			serviceSeen: false,
			serviceEnded: false,
		})
		expect(m.kill).not.toHaveBeenCalled()
	})

	it('does not end the service while it ends on its own inside the grace period', async () => {
		let gone = false
		const m = machine(() =>
			gone ? [] : [proc(300, 4, launcher), proc(301, 300, app, 'schedule service daemon')],
		)
		const done = m.run()
		await vi.advanceTimersByTimeAsync(1_000)
		gone = true
		await vi.advanceTimersByTimeAsync(250)
		const result = await done
		expect(result.holders).toEqual([])
		expect(result.killed).toBe(0)
		expect(m.kill).not.toHaveBeenCalled()
	})

	it('ends a service that stays after the grace period, by its own number only', async () => {
		const live = new Set([301])
		const m = machine(
			() => [
				proc(300, 4, launcher),
				...(live.has(301) ? [proc(301, 300, app, 'schedule service daemon')] : []),
			],
			(pid) => live.delete(pid),
		)
		const done = m.run()
		await vi.advanceTimersByTimeAsync(4_999)
		expect(m.kill).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(2_000)
		const result = await done
		expect(m.kill).toHaveBeenCalledTimes(1)
		expect(m.kill).toHaveBeenCalledWith(301)
		expect(result.holders).toEqual([])
		expect(result.killed).toBe(1)
	})

	it('gives up after the grace plus the force period when an owned process will not end', async () => {
		const m = machine(() => [
			proc(300, 4, launcher),
			proc(301, 300, app, 'schedule service daemon'),
		])
		const done = m.run()
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		expect(result.holders).toEqual([{ pid: 301, role: 'service' }])
		expect(result.waitedMs).toBe(10_000)
		expect(m.kill).toHaveBeenCalledTimes(1)
	})

	it('reports a foreign holder at once and waits for nothing', async () => {
		const m = machine(() => [proc(400, 4, app)])
		await expect(m.run()).resolves.toMatchObject({
			holders: [{ pid: 400, role: 'app' }],
			waitedMs: 0,
		})
		expect(m.kill).not.toHaveBeenCalled()
	})

	it('treats a process list that cannot be read as nothing to end', async () => {
		const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
		const result = await quiesceInstall({
			root,
			ownPid: APP,
			table: async () => {
				throw new Error('no powershell')
			},
			kill: async () => undefined,
			sleep,
		})
		expect(result.holders).toEqual([])
	})
})

describe('the words for a holder', () => {
	it('names the service and a second copy in plain words, with no command and no blame for windows', () => {
		const service = blockedMessage([{ pid: 301, role: 'service' }])
		expect(service).toContain('background service')
		expect(service).toContain('Try again')
		const copy = blockedMessage([{ pid: 4812, role: 'app' }])
		expect(copy).toContain('Another copy of Namzu is still open (process number 4812)')
		expect(copy).toContain('Close it')
		expect(blockedMessage([])).toBe('')
		for (const text of [service, copy]) {
			expect(text).not.toMatch(/taskkill|powershell|cmd|\.exe|Task Manager/i)
			expect(text).toContain('Your current version is still in place')
		}
	})

	it('shortens a long list of copies', () => {
		const many = [1, 2, 3, 4, 5].map((pid) => ({ pid, role: 'app' as const }))
		expect(blockedMessage(many)).toContain('1, 2, 3 and more')
	})
})

describe('the launcher’s note', () => {
	let dir: string
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'namzu-blocked-'))
		mkdirSync(join(dir, 'logs'))
	})
	afterEach(() => rmSync(dir, { recursive: true, force: true }))

	const write = (note: unknown) =>
		writeFileSync(join(dir, 'logs', 'update-blocked.json'), JSON.stringify(note))

	it('reads the holders of a note written at or after the attempt', () => {
		write({ version: '0.8.77', at: 50, holders: [{ pid: 7264, role: 'service' }] })
		expect(readBlockedNote(dir, 50)).toEqual([{ pid: 7264, role: 'service' }])
	})

	it('ignores a note from before the attempt, a damaged note and a missing one', () => {
		write({ at: 10, holders: [{ pid: 1, role: 'app' }] })
		expect(readBlockedNote(dir, 50)).toEqual([])
		writeFileSync(join(dir, 'logs', 'update-blocked.json'), '{nope')
		expect(readBlockedNote(dir, 0)).toEqual([])
		expect(readBlockedNote(join(dir, 'missing'), 0)).toEqual([])
	})
})

describe('the process list script', () => {
	it('prints in UTF-8 so an install path with Turkish letters still matches the install', () => {
		expect(processTableScript).toMatch(
			/^\[Console\]::OutputEncoding\s*=\s*\[System\.Text\.Encoding\]::UTF8/,
		)
	})
})

describe('a real outside holder', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it("names it and leaves the app's own service running: nothing is ended, nothing is waited for", async () => {
		const kill = vi.fn(async () => undefined)
		const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
		const result = await quiesceInstall({
			root,
			ownPid: APP,
			table: async () => [
				proc(300, 4, launcher),
				proc(301, 300, app, 'schedule service daemon'),
				proc(400, 4, app),
			],
			kill,
			sleep,
		})
		expect(kill).not.toHaveBeenCalled()
		expect(result.holders).toEqual([{ pid: 400, role: 'app' }])
		expect(result.waitedMs).toBe(0)
		expect(result.serviceSeen).toBe(true)
	})

	it('does not end the service when the outside holder shows up during the grace period', async () => {
		const kill = vi.fn(async () => undefined)
		let late = false
		const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
		const done = quiesceInstall({
			root,
			ownPid: APP,
			table: async () => [
				proc(300, 4, launcher),
				proc(301, 300, app, 'schedule service daemon'),
				...(late ? [proc(400, 4, app)] : []),
			],
			kill,
			sleep,
		})
		await vi.advanceTimersByTimeAsync(1_000)
		late = true
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		expect(kill).not.toHaveBeenCalled()
		expect(result.holders).toEqual([{ pid: 400, role: 'app' }])
	})

	it('says whether the service was seen running when it ends by itself', async () => {
		let gone = false
		const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
		const done = quiesceInstall({
			root,
			ownPid: APP,
			table: async () =>
				gone ? [] : [proc(300, 4, launcher), proc(301, 300, app, 'schedule service daemon')],
			kill: async () => undefined,
			sleep,
		})
		await vi.advanceTimersByTimeAsync(500)
		gone = true
		await vi.advanceTimersByTimeAsync(500)
		await expect(done).resolves.toMatchObject({ holders: [], serviceSeen: true })
	})
})

describe('what a crash or an outside holder must not leave behind', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())
	const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

	it('tells the app the service is running before anything is ended, so a crash mid-step still restarts it', async () => {
		const order: string[] = []
		let gone = false
		const done = quiesceInstall({
			root,
			ownPid: APP,
			table: async () =>
				gone ? [] : [proc(300, 4, launcher), proc(301, 300, app, 'schedule service daemon')],
			kill: async () => {
				order.push('kill')
				gone = true
			},
			sleep,
			onServiceSeen: () => order.push('seen'),
		})
		await vi.advanceTimersByTimeAsync(10_000)
		await done
		expect(order).toEqual(['seen', 'kill'])
	})

	it('says the service was ended only when it is gone at the end', async () => {
		let gone = false
		const ended = quiesceInstall({
			root,
			ownPid: APP,
			table: async () =>
				gone ? [] : [proc(300, 4, launcher), proc(301, 300, app, 'schedule service daemon')],
			kill: async () => {
				gone = true
			},
			sleep,
		})
		await vi.advanceTimersByTimeAsync(10_000)
		await expect(ended).resolves.toMatchObject({ serviceSeen: true, serviceEnded: true })
		const outside = await quiesceInstall({
			root,
			ownPid: APP,
			table: async () => [
				proc(300, 4, launcher),
				proc(301, 300, app, 'schedule service daemon'),
				proc(400, 4, app),
			],
			kill: async () => undefined,
			sleep,
		})
		expect(outside).toMatchObject({ serviceSeen: true, serviceEnded: false })
	})

	it('reads a process list that starts with a byte order mark', () => {
		const rows = parseProcessTable(`\uFEFF7264\t4\t${app}\tx\n12\t1\t${app}\ty\n`)
		expect(rows.map((r) => r.pid)).toEqual([7264, 12])
	})
})

describe('the hand-over note that keeps the service from starting', () => {
	let dir: string
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'namzu-handover-'))
	})
	afterEach(() => rmSync(dir, { recursive: true, force: true }))

	it('ends two minutes from now and carries what the launcher needs to start the service again', () => {
		writeHandoverNote(dir, { now: 1_000, service: true, home: 'C:\\Users\\a\\.namzu' })
		const note = JSON.parse(readFileSync(join(dir, 'logs', 'update-handover.json'), 'utf8'))
		expect(handoverNoteMs).toBe(120_000)
		expect(note).toEqual({
			at: 1_000,
			until: 121_000,
			service: true,
			home: 'C:\\Users\\a\\.namzu',
		})
	})

	it('is removed when the hand-over fails or is over', () => {
		writeHandoverNote(dir, { now: 1, service: false, home: 'C:\\h' })
		clearHandoverNote(dir)
		expect(existsSync(join(dir, 'logs', 'update-handover.json'))).toBe(false)
		expect(() => clearHandoverNote(dir)).not.toThrow()
	})

	it('starts the service again through the launcher of this install, detached', () => {
		const spawn = vi.fn()
		restartService(root, 'C:\\Users\\a\\.namzu', spawn)
		expect(spawn).toHaveBeenCalledWith(
			`${root}\\Namzu.exe`,
			['--schedule-daemon', '--home', 'C:\\Users\\a\\.namzu'],
			root,
		)
	})
})
