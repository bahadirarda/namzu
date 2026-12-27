import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	type Holder,
	type ProcInfo,
	blockedMessage,
	canCloseCopies,
	classify,
	clearHandoverNote,
	handoverNoteMs,
	isCountedImage,
	longImages,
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
/** When a listed process of these cases started. */
const started = 1_800_000_000_000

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
			proc(201, 200, app, `"${app}" "${root}\\app-0.8.74\\resources\\cli\\bin.js" acp --desktop`),
			proc(300, 4, launcher, '--schedule-daemon'),
			proc(301, 300, app, 'schedule service daemon'),
			proc(400, 4, app, 'a second copy'),
			proc(500, 1, 'C:\\Other\\Namzu\\app-0.8.74\\Namzu-app.exe'),
		]
		const { owned, foreign } = classify(table, root, APP)
		expect(owned).toEqual([
			{ pid: 201, role: 'app', kind: 'helper' },
			{ pid: 301, role: 'service', kind: 'service' },
		])
		expect(foreign).toEqual([{ pid: 400, role: 'copy', kind: 'copy' }])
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

describe('a path spelled with short names', () => {
	it('is resolved to the long path before it is compared, and left alone when it cannot be', () => {
		const short = 'C:\\USERS\\SAHIN~1\\AppData\\Local\\Programs\\Namzu\\app-0.8.74\\Namzu-app.exe'
		const rows = [proc(500, 4, short), proc(501, 4, app), proc(502, 4, `${short}x`)]
		const out = longImages(rows, (p) => {
			if (p === short) return app
			throw new Error('gone')
		})
		expect(out.map((r) => r.image)).toEqual([app, app, `${short}x`])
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
			kinds: { helper: 0, run: 0, service: 0, copy: 0 },
			runsEnded: 0,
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
				...(live.has(301) ? [{ ...proc(301, 300, app, 'schedule service daemon'), started }] : []),
			],
			(pid) => live.delete(pid),
		)
		const done = m.run()
		await vi.advanceTimersByTimeAsync(4_999)
		expect(m.kill).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(2_000)
		const result = await done
		expect(m.kill).toHaveBeenCalledTimes(1)
		// The whole identity goes with the number, so that no later process given it is ended.
		expect(m.kill).toHaveBeenCalledWith(301, {
			pid: 301,
			role: 'service',
			kind: 'service',
			started,
			image: app,
		})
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
		const copy = blockedMessage([{ pid: 4812, role: 'copy' }])
		expect(copy).toContain('Another copy of Namzu is open.')
		expect(copy).toContain('Close and update, or close it yourself and press Restart')
		expect(blockedMessage([])).toBe('')
		for (const text of [service, copy]) {
			expect(text).not.toMatch(/taskkill|powershell|cmd|\.exe|Task Manager/i)
			expect(text).toContain('Your current version is still in place')
			// A process number is nothing a person can act on.
			expect(text).not.toMatch(/process number|4812|301/)
		}
	})

	it('names several copies in the plural', () => {
		const many = [1, 2, 3, 4, 5].map((pid) => ({ pid, role: 'copy' as const }))
		const text = blockedMessage(many)
		expect(text).toContain('Other copies of Namzu are open.')
		expect(text).toContain('Close and update, or close them yourself and press Restart')
		expect(text).not.toMatch(/\d/)
		const refused = blockedMessage(many.map((holder) => ({ ...holder, refused: true as const })))
		expect(refused).toContain('isn’t allowed to close them')
		expect(refused).toContain('Close them yourself, then press Try again.')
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
		// What the launcher names that is not the service is a second copy.
		write({ at: 60, holders: [{ pid: 9, role: 'app' }] })
		expect(readBlockedNote(dir, 50)).toEqual([{ pid: 9, role: 'copy' }])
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
	const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

	it('names a second copy and never ends it unasked, while what the app owns is still ended', async () => {
		const live = new Set([301, 400])
		const kill = vi.fn(async (pid: number) => {
			if (pid !== 400) live.delete(pid)
		})
		const done = quiesceInstall({
			root,
			ownPid: APP,
			table: async () => [
				proc(300, 4, launcher),
				...(live.has(301) ? [{ ...proc(301, 300, app, 'schedule service daemon'), started }] : []),
				proc(400, 4, app, `"${app}"`),
			],
			kill,
			sleep,
		})
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		expect(kill).toHaveBeenCalledTimes(1)
		expect(kill).toHaveBeenCalledWith(301, {
			pid: 301,
			role: 'service',
			kind: 'service',
			started,
			image: app,
		})
		expect(result.holders).toEqual([{ pid: 400, role: 'copy' }])
		expect(result.serviceEnded).toBe(true)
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
		const stuck = quiesceInstall({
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
		await vi.advanceTimersByTimeAsync(10_000)
		const outside = await stuck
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

describe('closing Namzu’s own processes by what they are', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())
	const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
	const cli = `"${app}" "${root}\\app-0.8.74\\resources\\cli\\bin.js"`

	/** A machine whose processes leave when they are killed, or on their own at `exitsAt`. */
	function machine(rows: ProcInfo[], opts: { stubborn?: number[]; refuse?: number[] } = {}) {
		const live = new Map(rows.map((r) => [r.pid, r]))
		const kill = vi.fn(async (pid: number) => {
			if (opts.refuse?.includes(pid)) throw new Error('access denied')
			if (opts.stubborn?.includes(pid)) return
			// A tree kill: the process and everything below it.
			live.delete(pid)
			for (const row of [...live.values()]) if (row.parentPid === pid) live.delete(row.pid)
		})
		const record = vi.fn()
		return {
			live,
			kill,
			record,
			run: (extra: { closeCopies?: boolean; covered?: Holder[] } = {}) =>
				quiesceInstall({
					root,
					ownPid: APP,
					table: async () => [...live.values()],
					kill,
					sleep,
					record,
					...extra,
				}),
		}
	}

	it('ends an orphaned engine, a scheduled run and the service after the grace period, and counts them by kind', async () => {
		const m = machine([
			proc(201, 9999, app, `${cli} acp --desktop`),
			proc(202, 9999, app, `${cli} schedule __fire job-1`),
			proc(300, 4, launcher),
			proc(301, 300, app, 'schedule service daemon'),
		])
		const done = m.run()
		await vi.advanceTimersByTimeAsync(4_999)
		expect(m.kill).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1_000)
		const result = await done
		expect(m.kill.mock.calls.map(([pid]) => pid).sort()).toEqual([201, 202, 301])
		expect(result.holders).toEqual([])
		expect(result.kinds).toEqual({ helper: 1, run: 1, service: 1, copy: 0 })
		expect(result.runsEnded).toBe(1)
		expect(result.serviceEnded).toBe(true)
	})

	it('ends a helper of this install whatever happened to its parent, with no wait when it ends itself', async () => {
		const m = machine([proc(210, 4242, app, `${cli} daemon run`)])
		const done = m.run()
		await vi.advanceTimersByTimeAsync(250)
		m.live.clear()
		await vi.advanceTimersByTimeAsync(250)
		const result = await done
		expect(result.holders).toEqual([])
		expect(m.kill).not.toHaveBeenCalled()
	})

	it('never touches a node-mode helper that belongs to another install folder', async () => {
		const other = 'C:\\Other\\Namzu'
		const m = machine([
			proc(
				600,
				1,
				`${other}\\app-0.8.74\\Namzu-app.exe`,
				`"${other}\\app-0.8.74\\Namzu-app.exe" "${other}\\app-0.8.74\\resources\\cli\\bin.js" acp --desktop`,
			),
			proc(601, 1, 'C:\\Program Files\\nodejs\\node.exe', 'node server.js schedule __fire'),
		])
		const result = await m.run()
		expect(m.kill).not.toHaveBeenCalled()
		expect(result.holders).toEqual([])
		expect(result.kinds).toEqual({ helper: 0, run: 0, service: 0, copy: 0 })
	})

	it('names a real second copy and ends only the helpers without it', async () => {
		const m = machine([proc(201, 9999, app, `${cli} acp --desktop`), proc(400, 4, app, `"${app}"`)])
		const done = m.run()
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		expect(m.kill.mock.calls.map(([pid]) => pid)).toEqual([201])
		expect(result.holders).toEqual([{ pid: 400, role: 'copy' }])
		expect(result.kinds.copy).toBe(1)
	})

	it('closes the second copy, and its browser helpers go with it, when the person asked', async () => {
		const m = machine([
			proc(400, 4, app, `"${app}"`),
			proc(401, 400, app, `"${app}" --type=renderer`),
		])
		const done = m.run({ closeCopies: true })
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		// One tree kill for the copy: its renderer is not a holder of its own.
		expect(m.kill.mock.calls.map(([pid]) => pid)).toEqual([400])
		expect(result.holders).toEqual([])
		// No grace for a copy the person asked to close.
		expect(result.waitedMs).toBe(250)
	})

	const shown: Holder = { pid: 400, role: 'copy', started, image: app }
	const other = `${root}\\app-0.8.75\\Namzu-app.exe`
	it.each([
		['the copy the person was shown', { started, image: app }, true],
		['a later process given its number', { started: started + 1, image: app }, false],
		['another program given its number', { started, image: other }, false],
		['one whose start is not known', { image: app }, false],
	])('closes, on the person’s word, only %s', async (_, identity, closed) => {
		const m = machine([{ ...proc(400, 4, identity.image, `"${identity.image}"`), ...identity }])
		const done = m.run({ closeCopies: true, covered: [shown] })
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		expect(m.kill.mock.calls.map(([pid]) => pid)).toEqual(closed ? [400] : [])
		expect(result.holders.map(({ pid }) => pid)).toEqual(closed ? [] : [400])
	})

	it('forces a process that will not exit by itself, and reports one that still stays after the wait', async () => {
		const m = machine([proc(201, 9999, app, `${cli} acp --desktop`)], { stubborn: [201] })
		const done = m.run()
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		expect(m.kill).toHaveBeenCalledTimes(1)
		expect(result.waitedMs).toBe(10_000)
		expect(result.holders).toEqual([{ pid: 201, role: 'app' }])
	})

	it('says plainly that a copy it was not allowed to close is the person’s to close', async () => {
		const m = machine([proc(400, 4, app, `"${app}"`)], { refuse: [400] })
		const done = m.run({ closeCopies: true })
		await vi.advanceTimersByTimeAsync(10_000)
		const result = await done
		expect(result.holders).toEqual([{ pid: 400, role: 'copy', refused: true }])
		expect(canCloseCopies(result.holders)).toBe(false)
		const text = blockedMessage(result.holders)
		expect(text).toContain('isn’t allowed to close it')
		expect(text).toContain('Close it yourself, then press Try again.')
		expect(text).not.toContain('Close and update')
		expect(canCloseCopies([{ pid: 400, role: 'copy' }])).toBe(true)
	})

	it('treats a leftover browser helper of a dead browser process as ours to end', async () => {
		const m = machine([proc(500, 7777, app, `"${app}" --type=gpu-process`)])
		const done = m.run()
		await vi.advanceTimersByTimeAsync(10_000)
		await done
		expect(m.kill).toHaveBeenCalledWith(500, { pid: 500, role: 'app', kind: 'helper' })
	})

	it('keeps the process numbers and kinds only in what it records', async () => {
		const m = machine([proc(201, 9999, app, `${cli} acp --desktop`)])
		const done = m.run()
		await vi.advanceTimersByTimeAsync(10_000)
		await done
		for (const [line] of m.record.mock.calls) expect(line).not.toMatch(/bin\.js|acp|Namzu-app/)
	})
})
