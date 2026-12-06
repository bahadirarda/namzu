import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	APP_PROTOCOL,
	type HandoverInput,
	helperPath,
	logPath,
	logStamp,
	parseSelftest,
	readyWaitMs,
	speaksProtocol,
	stagedDirFor,
	stagedHelperPath,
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
				...(typeof command.protocol === 'number' ? { protocol: command.protocol } : {}),
				...(typeof command.via === 'string'
					? { via: command.via as 'staged-helper' | 'installed-helper' }
					: {}),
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

const stagedDir = stagedDirFor(input.installDir, '2.0.0')
const stagedHelper = stagedHelperPath(input.installDir, '2.0.0')
const installedHelper = helperPath(input.resourcesPath)
const temp = 'C:\\Users\\ada\\AppData\\Local\\Temp\\namzu-updater-x1\\namzu-updater.exe'

type Said = string | undefined
interface Options {
	present?: string[]
	/** What `--selftest` printed, by the file it was copied from; absent means it did not answer. */
	said?: Record<string, Said>
	lockHeld?: boolean
}
const ok1 = 'namzu-updater/1\naccepts 1-1'

function setup({ present, said, lockHeld }: Options = {}) {
	const have = present ?? [stagedDir, stagedHelper, installedHelper]
	const answers = said ?? { [stagedHelper]: ok1, [installedHelper]: ok1 }
	const children: FakeChild[] = []
	const spawned: { file: string; args: string[] }[] = []
	const copies: { from: string; to: string }[] = []
	const records: string[] = []
	let n = 0
	const deps = {
		exists: (path: string) => have.includes(path),
		makeTempDir: () => `C:\\Users\\ada\\AppData\\Local\\Temp\\namzu-updater-x${++n}`,
		copy: (from: string, to: string) => {
			copies.push({ from, to })
		},
		selftest: async (file: string) => {
			const from = copies.find((c) => c.to === file)?.from ?? ''
			return answers[from]
		},
		spawn: (file: string, args: string[]) => {
			const child = new FakeChild()
			children.push(child)
			spawned.push({ file, args })
			return child as unknown as ChildProcess
		},
		now: () => new Date('2026-12-06T10:15:00Z'),
		record: (line: string) => records.push(line),
		lockHeld: () => lockHeld === true,
	}
	return { children, spawned, copies, records, deps }
}

/** Lets the async choice reach the point where it waits for `ready`. */
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('the self test protocol (conformance/namzu-updater/protocol.json)', () => {
	const protocol = JSON.parse(
		readFileSync(
			new URL('../../../../conformance/namzu-updater/protocol.json', import.meta.url),
			'utf8',
		),
	) as {
		cases: {
			name: string
			output: string
			app: number
			helper: { current: number; min: number; max: number } | null
			speaks: boolean
		}[]
	}
	for (const c of protocol.cases)
		it(c.name, () => {
			const said = parseSelftest(c.output)
			expect(said ?? null).toEqual(c.helper)
			expect(speaksProtocol(said, c.app)).toBe(c.speaks)
		})
})

describe('startUpdater', () => {
	it("answers 'missing' with the installer path when no staged copy waits", async () => {
		const { deps, spawned } = setup({ present: [installedHelper] })
		await expect(startUpdater(input, deps)).resolves.toEqual({
			result: 'missing',
			path: 'installer',
		})
		expect(spawned).toEqual([])
	})

	it("answers 'missing' when neither helper was packed", async () => {
		const { deps, spawned, copies } = setup({ present: [stagedDir] })
		await expect(startUpdater(input, deps)).resolves.toEqual({
			result: 'missing',
			path: 'installer',
		})
		expect(spawned).toEqual([])
		expect(copies).toEqual([])
	})

	it('runs the helper of the staged copy, copied out of the install folder, with the shared command line', async () => {
		const { deps, spawned, copies, children } = setup()
		const started = startUpdater(input, deps)
		await settle()
		children[0]?.stdout.emit('data', Buffer.from('ready\r\n'))
		await expect(started).resolves.toEqual({ result: 'started', path: 'staged-helper' })
		// Only the staged copy's helper was touched; the installed one is never run when it works.
		expect(copies).toEqual([{ from: stagedHelper, to: temp }])
		expect(temp.startsWith(input.installDir)).toBe(false)
		expect(spawned).toHaveLength(1)
		expect(spawned[0]?.file).toBe(temp)
		expect(spawned[0]?.args).toEqual(
			updaterArgs({
				...input,
				log: logPath(input.localAppData, new Date('2026-12-06T10:15:00Z')),
				protocol: APP_PROTOCOL,
				via: 'staged-helper',
			}),
		)
		expect(children[0]?.unref).toHaveBeenCalled()
		expect(children[0]?.stdout.destroy).toHaveBeenCalled()
	})

	it('runs a newer staged helper that still accepts this app protocol', async () => {
		const { deps, spawned, children } = setup({
			said: { [stagedHelper]: 'namzu-updater/2\naccepts 1-2', [installedHelper]: ok1 },
		})
		const started = startUpdater(input, deps)
		await settle()
		children[0]?.stdout.emit('data', Buffer.from('ready\n'))
		await expect(started).resolves.toEqual({ result: 'started', path: 'staged-helper' })
		expect(spawned[0]?.args).toContain('--protocol')
	})

	it('does not run a copy that would sit inside a folder that is renamed', async () => {
		const { deps, spawned } = setup({ present: [stagedDir, stagedHelper] })
		deps.makeTempDir = () => `${input.installDir}\\tmp`
		const out = await startUpdater(input, deps)
		expect(out.result).toBe('failed')
		expect(out.path).toBe('installer')
		expect(spawned).toEqual([])
		deps.makeTempDir = () => `${stagedDir}\\tmp`
		expect((await startUpdater(input, deps)).result).toBe('failed')
		expect(spawned).toEqual([])
	})

	it('waits for the whole ready line, which may arrive in pieces', async () => {
		const { deps, children } = setup()
		let result: string | undefined
		void startUpdater(input, deps).then((r) => {
			result = r.result
		})
		await settle()
		children[0]?.stdout.emit('data', Buffer.from('rea'))
		await settle()
		expect(result).toBeUndefined()
		children[0]?.stdout.emit('data', Buffer.from('dy\n'))
		await settle()
		expect(result).toBe('started')
	})

	it('goes on after the wait when a slow start has said nothing yet', async () => {
		const { deps, records } = setup()
		const started = startUpdater(input, deps)
		await settle()
		await vi.advanceTimersByTimeAsync(readyWaitMs)
		await expect(started).resolves.toEqual({ result: 'started', path: 'staged-helper' })
		expect(records.join('\n')).toContain('did not say ready in time')
	})

	it("answers 'busy' and starts nothing while a helper of an earlier attempt holds the lock", async () => {
		const { deps, spawned, copies } = setup({ lockHeld: true })
		await expect(startUpdater(input, deps)).resolves.toEqual({
			result: 'busy',
			path: 'installer',
		})
		expect(spawned).toEqual([])
		expect(copies).toEqual([])
	})

	it('does not try the other helper when one exits 3 (another updater is running)', async () => {
		const { deps, children, spawned } = setup()
		const started = startUpdater(input, deps)
		await settle()
		children[0]?.emit('exit', 3)
		await expect(started).resolves.toEqual({ result: 'busy', path: 'staged-helper' })
		expect(spawned).toHaveLength(1)
	})
})

describe('the fallback order (conformance/namzu-updater/protocol.json)', () => {
	const order = JSON.parse(
		readFileSync(
			new URL('../../../../conformance/namzu-updater/protocol.json', import.meta.url),
			'utf8',
		),
	) as { order: { cases: { name: string; staged: string; installed: string; path: string }[] } }

	/** What each state of a helper means for the fake: its files, its answer and how it starts. */
	function state(kind: string, file: string) {
		if (kind === 'absent') return { present: false as const }
		if (kind === 'broken')
			return { present: true as const, said: undefined as Said, crashes: false }
		if (kind === 'other-protocol')
			return { present: true as const, said: 'namzu-updater/9\naccepts 5-9', crashes: false }
		if (kind === 'crashes') return { present: true as const, said: ok1, crashes: true }
		return { present: true as const, said: ok1, crashes: false, file }
	}

	for (const c of order.order.cases)
		it(c.name, async () => {
			const staged = state(c.staged, stagedHelper)
			const installed = state(c.installed, installedHelper)
			const present = [stagedDir]
			const said: Record<string, Said> = {}
			if (staged.present) {
				present.push(stagedHelper)
				said[stagedHelper] = staged.said
			}
			if (installed.present) {
				present.push(installedHelper)
				said[installedHelper] = installed.said
			}
			const { deps, children, spawned } = setup({ present, said })
			const run = startUpdater(input, deps)
			// Whichever helper is started says ready, except one that is meant to crash.
			let seen = 0
			for (let round = 0; round < 4 && seen <= children.length; round++) {
				await settle()
				const child = children[seen]
				if (!child) break
				seen++
				const crashing =
					spawned[seen - 1]?.args.includes('staged-helper') && staged.present && staged.crashes
				if (crashing) child.emit('exit', 1)
				else child.stdout.emit('data', Buffer.from('ready\n'))
			}
			const out = await run
			expect(out.path, c.name).toBe(c.path)
			if (c.path === 'installer') expect(['failed', 'missing']).toContain(out.result)
			else expect(out.result).toBe('started')
		})

	it('records why a helper was passed over, for the update log', async () => {
		const { deps, records, children } = setup({
			said: { [stagedHelper]: undefined, [installedHelper]: ok1 },
		})
		const run = startUpdater(input, deps)
		await settle()
		children[0]?.stdout.emit('data', Buffer.from('ready\n'))
		await expect(run).resolves.toEqual({ result: 'started', path: 'installed-helper' })
		expect(records.join('\n')).toContain('staged-helper: self test did not answer')
	})
})
