import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	type HandoverInput,
	helperPath,
	logPath,
	logStamp,
	readyWaitMs,
	stagedDirFor,
	startUpdater,
	updaterArgs,
} from './update-handover.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const vectors = JSON.parse(
	readFileSync(new URL('../../../../conformance/namzu-updater/args.json', import.meta.url), 'utf8'),
) as {
	cases: { name: string; argv: string[]; command: Record<string, unknown> }[]
}

describe('the command line', () => {
	it('is the one the crate parses (conformance/namzu-updater/args.json)', () => {
		const updates = vectors.cases.filter((c) => c.command.command === 'update')
		expect(updates.length).toBeGreaterThan(1)
		for (const { name, argv, command } of updates) {
			const built = updaterArgs({
				installDir: command.install as string,
				version: command.version as string,
				pid: command.pid as number,
				log: command.log as string,
				userData: command.userData as string,
				relaunchArgs: command.relaunchArgs as string[],
			})
			expect(built, name).toEqual(argv)
			// The staged folder is derived, never passed in: the line names the same one.
			expect(argv[argv.indexOf('--staged') + 1]).toBe(
				stagedDirFor(command.install as string, command.version as string),
			)
		}
	})

	it('names the log by its UTC time and keeps it under %LOCALAPPDATA%\\Namzu\\logs', () => {
		const at = new Date('2026-12-06T10:15:00.123Z')
		expect(logStamp(at)).toBe('20261206T101500Z')
		expect(logPath('C:\\Users\\ada\\AppData\\Local', at)).toBe(
			'C:\\Users\\ada\\AppData\\Local\\Namzu\\logs\\updater-20261206T101500Z.log',
		)
	})
})

class FakeChild extends EventEmitter {
	stdout = Object.assign(new EventEmitter(), { destroy: vi.fn() })
	unref = vi.fn()
}

const input: HandoverInput = {
	installDir: 'C:\\Users\\ada\\AppData\\Local\\Programs\\Namzu',
	version: '2.0.0',
	pid: 4242,
	userData: 'C:\\Users\\ada\\AppData\\Roaming\\Namzu',
	localAppData: 'C:\\Users\\ada\\AppData\\Local',
	resourcesPath: 'C:\\Users\\ada\\AppData\\Local\\Programs\\Namzu\\resources',
}

function setup(
	present: string[] = [helperPath(input.resourcesPath), stagedDirFor(input.installDir, '2.0.0')],
) {
	const child = new FakeChild()
	const spawned: { file: string; args: string[] }[] = []
	const copies: { from: string; to: string }[] = []
	const records: string[] = []
	const deps = {
		exists: (path: string) => present.includes(path),
		makeTempDir: () => 'C:\\Users\\ada\\AppData\\Local\\Temp\\namzu-updater-x1',
		copy: (from: string, to: string) => {
			copies.push({ from, to })
		},
		spawn: (file: string, args: string[]) => {
			spawned.push({ file, args })
			return child as unknown as ChildProcess
		},
		now: () => new Date('2026-12-06T10:15:00Z'),
		record: (line: string) => records.push(line),
	}
	return { child, spawned, copies, records, deps }
}

describe('startUpdater', () => {
	it("answers 'missing' without touching anything when the helper was not packed", async () => {
		const { deps, spawned, copies } = setup([stagedDirFor(input.installDir, '2.0.0')])
		await expect(startUpdater(input, deps)).resolves.toBe('missing')
		expect(spawned).toEqual([])
		expect(copies).toEqual([])
	})

	it("answers 'missing' when no staged copy waits, so the installer does the whole job", async () => {
		const { deps, spawned } = setup([helperPath(input.resourcesPath)])
		await expect(startUpdater(input, deps)).resolves.toBe('missing')
		expect(spawned).toEqual([])
	})

	it('copies the helper out of the install folder and runs the copy with the shared command line', async () => {
		const { deps, spawned, copies, child } = setup()
		const started = startUpdater(input, deps)
		child.stdout.emit('data', Buffer.from('ready\r\n'))
		await expect(started).resolves.toBe('started')
		const copy = 'C:\\Users\\ada\\AppData\\Local\\Temp\\namzu-updater-x1\\namzu-updater.exe'
		expect(copies).toEqual([{ from: helperPath(input.resourcesPath), to: copy }])
		expect(copy.startsWith(input.installDir)).toBe(false)
		expect(spawned).toHaveLength(1)
		expect(spawned[0]?.file).toBe(copy)
		expect(spawned[0]?.args).toEqual(
			updaterArgs({
				...input,
				log: logPath(input.localAppData, new Date('2026-12-06T10:15:00Z')),
			}),
		)
		expect(child.unref).toHaveBeenCalled()
		expect(child.stdout.destroy).toHaveBeenCalled()
	})

	it('does not run a copy that would sit inside the folder it is about to rename', async () => {
		const { deps, spawned } = setup()
		deps.makeTempDir = () => `${input.installDir}\\tmp`
		await expect(startUpdater(input, deps)).resolves.toBe('failed')
		expect(spawned).toEqual([])
	})

	it('waits for the whole ready line, which may arrive in pieces', async () => {
		const { deps, child } = setup()
		let result: string | undefined
		void startUpdater(input, deps).then((r) => {
			result = r
		})
		child.stdout.emit('data', Buffer.from('rea'))
		await vi.advanceTimersByTimeAsync(0)
		expect(result).toBeUndefined()
		child.stdout.emit('data', Buffer.from('dy\n'))
		await vi.advanceTimersByTimeAsync(0)
		expect(result).toBe('started')
	})

	it("answers 'failed' when the helper ends before saying ready (it did not take the lock)", async () => {
		const { deps, child, records } = setup()
		const started = startUpdater(input, deps)
		child.emit('exit', 3)
		await expect(started).resolves.toBe('failed')
		expect(records.join()).toContain('exited before ready (3)')
	})

	it("answers 'failed' when the copy cannot be started or made", async () => {
		const a = setup()
		a.deps.spawn = () => {
			throw new Error('EACCES')
		}
		await expect(startUpdater(input, a.deps)).resolves.toBe('failed')
		const b = setup()
		b.deps.copy = () => {
			throw new Error('disk full')
		}
		await expect(startUpdater(input, b.deps)).resolves.toBe('failed')
		const c = setup()
		const run = startUpdater(input, c.deps)
		c.child.emit('error', new Error('spawn UNKNOWN'))
		await expect(run).resolves.toBe('failed')
	})

	it('goes on after the wait when a slow start has said nothing yet', async () => {
		const { deps, records } = setup()
		const started = startUpdater(input, deps)
		await vi.advanceTimersByTimeAsync(readyWaitMs)
		await expect(started).resolves.toBe('started')
		expect(records).toContain('updater did not say ready in time')
	})
})
