import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	CHECK_TIMEOUT_MS,
	DocumentRuntimeKeeper,
	type RunPython,
	checkDocumentRuntime,
	findDocumentRuntime,
	readRuntime,
	withDocumentRuntime,
} from './document-runtime.js'
import { tmpRoot } from './test-temp-root.js'

function makeRuntime(
	root: string,
	over: Record<string, unknown> = {},
	options: { interpreter?: boolean } = {},
): void {
	mkdirSync(join(root, 'python', 'bin'), { recursive: true })
	if (options.interpreter !== false) writeFileSync(join(root, 'python', 'bin', 'python3'), 'x')
	writeFileSync(
		join(root, 'runtime.json'),
		JSON.stringify({
			schema: 1,
			runtimeVersion: '1.0.0',
			pythonVersion: '3.12.14',
			platform: 'linux-x64',
			interpreter: 'python/bin/python3',
			packages: [{ name: 'a' }, { name: 'b' }],
			...over,
		}),
	)
}

describe('the document runtime folder', () => {
	it('reads a valid folder and names why an invalid one is refused', () => {
		const root = tmpRoot('namzu-docrt-')
		makeRuntime(root)
		expect(readRuntime(root, 'bundled', 'linux', 'x64')).toMatchObject({
			runtimeVersion: '1.0.0',
			packageCount: 2,
			interpreter: join(root, 'python', 'bin', 'python3'),
		})
		expect(readRuntime(root, 'bundled', 'win32', 'x64')).toMatchObject({ failure: 'missing' })
		const none = tmpRoot('namzu-docrt-')
		expect(readRuntime(none, 'bundled', 'linux', 'x64')).toMatchObject({ failure: 'missing' })
		const noInterpreter = tmpRoot('namzu-docrt-')
		makeRuntime(noInterpreter, {}, { interpreter: false })
		expect(readRuntime(noInterpreter, 'bundled', 'linux', 'x64')).toMatchObject({
			failure: 'missing',
		})
		const outside = tmpRoot('namzu-docrt-')
		makeRuntime(outside, { interpreter: '../python/bin/python3' })
		expect(readRuntime(outside, 'bundled', 'linux', 'x64')).toMatchObject({ failure: 'missing' })
	})

	it('prefers the app copy, then the newest one in the home folder', () => {
		const resources = tmpRoot('namzu-docrt-')
		const home = tmpRoot('namzu-docrt-')
		makeRuntime(join(home, '.namzu', 'runtimes', 'python', '1.2.0'), { runtimeVersion: '1.2.0' })
		makeRuntime(join(home, '.namzu', 'runtimes', 'python', '1.10.0'), { runtimeVersion: '1.10.0' })
		const base = { resourcesPath: resources, home, platform: 'linux' as const, arch: 'x64' }
		expect(findDocumentRuntime(base)).toMatchObject({ source: 'home', runtimeVersion: '1.10.0' })
		makeRuntime(join(resources, 'runtime', 'python'))
		expect(findDocumentRuntime(base)).toMatchObject({ source: 'bundled', runtimeVersion: '1.0.0' })
		const named = tmpRoot('namzu-docrt-')
		makeRuntime(named, { runtimeVersion: '9.0.0' })
		expect(findDocumentRuntime({ ...base, env: { NAMZU_PYTHON_RUNTIME: named } })).toMatchObject({
			runtimeVersion: '9.0.0',
		})
		expect(
			findDocumentRuntime({ ...base, env: { NAMZU_PYTHON_RUNTIME: '/nowhere' } }),
		).toMatchObject({ source: 'bundled' })
	})
})

describe('the real run', () => {
	const runtime = {
		root: '/r',
		interpreter: '/r/python/bin/python3',
		runtimeVersion: '1.0.0',
		pythonVersion: '3.12.14',
		packageCount: 2,
		source: 'bundled' as const,
	}
	it('passes only on a clean exit that prints ok, with a locked down environment', async () => {
		let seen: { args: string[]; env: NodeJS.ProcessEnv } | undefined
		const run: RunPython = async (_i, args, env) => {
			seen = { args, env }
			return { code: 0, stdout: 'ok', stderr: '', timedOut: false }
		}
		expect(await checkDocumentRuntime(runtime, run, 'linux')).toEqual({ ok: true })
		expect(seen?.args.slice(0, 2)).toEqual(['-I', '-B'])
		expect(seen?.env.PYTHONNOUSERSITE).toBe('1')
		expect(seen?.env.PYTHONPATH).toBeUndefined()
	})
	it('sorts failures into the four reasons', async () => {
		const result =
			(over: object): RunPython =>
			async () => ({
				code: 0,
				stdout: '',
				stderr: '',
				timedOut: false,
				...over,
			})
		expect(await checkDocumentRuntime(runtime, result({ startError: 'ENOENT' }))).toMatchObject({
			reason: 'start',
		})
		expect(
			await checkDocumentRuntime(runtime, result({ timedOut: true, code: null })),
		).toMatchObject({
			reason: 'timeout',
		})
		expect(
			await checkDocumentRuntime(runtime, result({ code: 1, stderr: 'a\nImportError: lxml\n' })),
		).toEqual({ ok: false, reason: 'import', detail: 'ImportError: lxml' })
		expect(await checkDocumentRuntime(runtime, result({ code: 0, stdout: 'nope' }))).toMatchObject({
			reason: 'import',
		})
	})
})

describe('the keeper', () => {
	function folders() {
		const resources = tmpRoot('namzu-docrt-')
		makeRuntime(join(resources, 'runtime', 'python'))
		const envDir = tmpRoot('namzu-docrt-')
		writeFileSync(join(envDir, 'added-requirements.txt'), 'six==1.16.0\nrequests==2.32.3\n')
		return { resources, envDir, home: tmpRoot('namzu-docrt-') }
	}

	function keeperFor(run: RunPython, shared = folders()) {
		return new DocumentRuntimeKeeper({
			resourcesPath: shared.resources,
			envDir: shared.envDir,
			home: shared.home,
			platform: 'linux',
			arch: 'x64',
			run,
			now: () => new Date('2026-12-06T10:00:00Z'),
		})
	}

	const neverRun: RunPython = async () => {
		throw new Error('status must not run Python')
	}

	it('reads what is installed from the files, starting no process', async () => {
		const keeper = keeperFor(neverRun)
		keeper.start()
		expect(await keeper.status()).toEqual({
			state: 'installed',
			runtimeVersion: '1.0.0',
			pythonVersion: '3.12.14',
			packageCount: 2,
			addedCount: 2,
			root: expect.any(String),
			source: 'bundled',
		})
	})

	it('reports Python as missing only when its folder is truly absent', async () => {
		const keeper = new DocumentRuntimeKeeper({
			resourcesPath: tmpRoot('namzu-docrt-'),
			home: tmpRoot('namzu-docrt-'),
			platform: 'linux',
			arch: 'x64',
			run: neverRun,
		})
		expect(await keeper.status()).toMatchObject({ state: 'missing' })
	})

	it('runs a real check only on request, with the generous limit, then keeps its result', async () => {
		const limits: number[] = []
		let release: (() => void) | undefined
		const run: RunPython = async (_i, _args, _env, timeoutMs) => {
			limits.push(timeoutMs)
			await new Promise<void>((resolve) => {
				release = resolve
			})
			return { code: 0, stdout: 'ok', stderr: '', timedOut: false }
		}
		const keeper = keeperFor(run)
		const done = keeper.recheck()
		for (let i = 0; i < 20 && release === undefined; i++) await Promise.resolve()
		expect(await keeper.status()).toEqual({ state: 'checking' })
		release?.()
		expect(await done).toMatchObject({
			state: 'installed',
			check: { ok: true, at: '2026-12-06T10:00:00.000Z' },
		})
		expect(limits).toEqual([CHECK_TIMEOUT_MS])
		expect(CHECK_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000)
		expect(await keeper.status()).toMatchObject({ state: 'installed', check: { ok: true } })
	})

	it('a failed check is a plain result beside the installed facts, not a changed state', async () => {
		const bad =
			(over: Partial<Awaited<ReturnType<RunPython>>>): RunPython =>
			async () => ({ code: 1, stdout: '', stderr: '', timedOut: false, ...over })
		expect(await keeperFor(bad({ code: 1, stderr: 'ImportError: lxml' })).recheck()).toMatchObject({
			state: 'installed',
			check: { ok: false, reason: 'import', detail: 'ImportError: lxml' },
		})
		expect(await keeperFor(bad({ code: null, timedOut: true })).recheck()).toMatchObject({
			state: 'installed',
			check: { ok: false, reason: 'timeout' },
		})
		expect(await keeperFor(bad({ startError: 'ENOENT', code: null })).recheck()).toMatchObject({
			state: 'installed',
			check: { ok: false, reason: 'start' },
		})
	})
})

describe('the engine environment', () => {
	it('points the engine at the app copy only when it is valid and nothing was set', () => {
		const resources = tmpRoot('namzu-docrt-')
		expect(withDocumentRuntime({ A: '1' }, resources, 'linux', 'x64')).toEqual({ A: '1' })
		makeRuntime(join(resources, 'runtime', 'python'))
		expect(withDocumentRuntime({ A: '1' }, resources, 'linux', 'x64')).toEqual({
			A: '1',
			NAMZU_PYTHON_RUNTIME: join(resources, 'runtime', 'python'),
		})
		// The app's data folder holds what `pip install` adds, so an app update keeps it.
		expect(withDocumentRuntime({ A: '1' }, resources, 'linux', 'x64', '/data/python-env')).toEqual({
			A: '1',
			NAMZU_PYTHON_RUNTIME: join(resources, 'runtime', 'python'),
			NAMZU_PYTHON_ENV_DIR: '/data/python-env',
		})
		expect(
			withDocumentRuntime({ NAMZU_PYTHON_ENV_DIR: '/mine' }, resources, 'linux', 'x64', '/data/x')
				.NAMZU_PYTHON_ENV_DIR,
		).toBe('/mine')
		const own = { NAMZU_PYTHON_RUNTIME: '/mine' }
		expect(withDocumentRuntime(own, resources, 'linux', 'x64')).toBe(own)
		expect(withDocumentRuntime({}, resources, 'win32', 'x64')).toEqual({})
		expect(withDocumentRuntime({}, undefined, 'linux', 'x64')).toEqual({})
		expect(withDocumentRuntime({}, undefined, 'linux', 'x64', '/data/python-env')).toEqual({})
	})
})
