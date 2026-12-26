import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	IMPORT_TIMEOUT_MS,
	type PythonRun,
	type PythonRunner,
	checkPythonRuntime,
	clearPythonHealthCache,
} from './python-health.js'
import {
	clearPythonRuntimeCache,
	compareRuntimeVersions,
	findPythonRuntime,
} from './python-runtime.js'
import {
	foundPythonRuntime,
	healthyPythonRuntime,
	presentPythonRuntime,
	resetPythonRuntimeState,
	startPythonRuntimeCheck,
} from './python-state.js'

let scratch: string
beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'namzu-pyrt-'))
	clearPythonHealthCache()
	resetPythonRuntimeState()
})
afterEach(() => rmSync(scratch, { recursive: true, force: true }))

const platform = 'linux' as const
const arch = 'x64'

/** A runtime folder whose "python" is a shell script standing in for the interpreter. */
function fakeRuntime(
	root: string,
	version: string,
	script = 'echo ok',
	extra: object = {},
): string {
	mkdirSync(join(root, 'python', 'bin'), { recursive: true })
	const interpreter = join(root, 'python', 'bin', 'python3')
	writeFileSync(interpreter, `#!/bin/sh\n${script}\n`)
	chmodSync(interpreter, 0o755)
	writeFileSync(
		join(root, 'runtime.json'),
		JSON.stringify({
			schema: 1,
			runtimeVersion: version,
			pythonVersion: '3.12.14',
			platform: 'linux-x64',
			interpreter: 'python/bin/python3',
			packages: [],
			...extra,
		}),
	)
	return root
}

const options = (home: string, env: NodeJS.ProcessEnv = {}) => ({
	env,
	home,
	platform,
	arch,
	fresh: true,
})

describe('findPythonRuntime', () => {
	it('prefers NAMZU_PYTHON_RUNTIME over the home folder', async () => {
		const home = join(scratch, 'home')
		fakeRuntime(join(home, '.namzu', 'runtimes', 'python', '1.0.0'), '1.0.0')
		const app = fakeRuntime(join(scratch, 'app'), '0.9.0')
		const found = await findPythonRuntime(options(home, { NAMZU_PYTHON_RUNTIME: app }))
		expect(found?.source).toBe('env')
		expect(found?.runtimeVersion).toBe('0.9.0')
		expect(found?.binDir).toBe(join(app, 'python', 'bin'))
	})

	it('takes the newest valid version by number, not by text', async () => {
		const home = join(scratch, 'home')
		const base = join(home, '.namzu', 'runtimes', 'python')
		fakeRuntime(join(base, '1.9.0'), '1.9.0')
		fakeRuntime(join(base, '1.10.0'), '1.10.0')
		expect((await findPythonRuntime(options(home)))?.runtimeVersion).toBe('1.10.0')
		expect(compareRuntimeVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
	})

	it('skips a folder for another platform, a bad manifest or a missing interpreter', async () => {
		const home = join(scratch, 'home')
		const base = join(home, '.namzu', 'runtimes', 'python')
		fakeRuntime(join(base, '3.0.0'), '3.0.0', 'echo ok', { platform: 'win32-x64' })
		fakeRuntime(join(base, '2.0.0'), '2.0.0', 'echo ok', { schema: 2 })
		fakeRuntime(join(base, '1.5.0'), '1.5.0', 'echo ok', { interpreter: '../escape' })
		mkdirSync(join(base, '1.4.0'), { recursive: true })
		writeFileSync(join(base, '1.4.0', 'runtime.json'), '{')
		fakeRuntime(join(base, '1.0.0'), '1.0.0')
		expect((await findPythonRuntime(options(home)))?.runtimeVersion).toBe('1.0.0')
	})

	it('accepts an interpreter that is a link to a file inside the folder, refuses one that leaves it', async () => {
		const home = join(scratch, 'home')
		const root = fakeRuntime(join(home, '.namzu', 'runtimes', 'python', '1.0.0'), '1.0.0')
		const real = join(root, 'python', 'bin', 'python3.12')
		writeFileSync(real, '#!/bin/sh\necho ok\n')
		rmSync(join(root, 'python', 'bin', 'python3'))
		symlinkSync('python3.12', join(root, 'python', 'bin', 'python3'))
		expect((await findPythonRuntime(options(home)))?.runtimeVersion).toBe('1.0.0')

		const outside = join(scratch, 'outside')
		writeFileSync(outside, 'x')
		rmSync(join(root, 'python', 'bin', 'python3'))
		symlinkSync(outside, join(root, 'python', 'bin', 'python3'))
		expect(await findPythonRuntime(options(home))).toBeUndefined()
	})

	it('finds a Desktop install when nothing else is there', async () => {
		const home = join(scratch, 'home')
		fakeRuntime(
			join(home, '.local', 'share', 'namzu-desktop', 'resources', 'runtime', 'python'),
			'1.0.0',
		)
		expect((await findPythonRuntime(options(home)))?.source).toBe('desktop')
	})

	it('answers undefined when there is none', async () => {
		expect(await findPythonRuntime(options(join(scratch, 'empty')))).toBeUndefined()
	})
})

describe('checkPythonRuntime', () => {
	async function load(root: string) {
		const found = await findPythonRuntime(
			options(join(scratch, 'home'), { NAMZU_PYTHON_RUNTIME: root }),
		)
		if (!found) throw new Error('fake runtime not found')
		return found
	}
	const ok = (stdout: string): PythonRun => ({ code: 0, stdout, stderr: '', timedOut: false })

	it('passes when the import line prints ok, and runs every time it is asked', async () => {
		const runtime = await load(fakeRuntime(join(scratch, 'ok'), '1.0.0'))
		let runs = 0
		const runner: PythonRunner = async () => {
			runs++
			return ok('ok')
		}
		expect((await checkPythonRuntime(runtime, { runner })).ok).toBe(true)
		expect((await checkPythonRuntime(runtime, { runner })).ok).toBe(true)
		expect(runs).toBe(2)
	})

	it('gives the interpreter a generous limit by default and the caller can set one', async () => {
		const runtime = await load(fakeRuntime(join(scratch, 'ok'), '1.0.0'))
		const seen: number[] = []
		const runner: PythonRunner = async (_i, _a, { timeoutMs }) => {
			seen.push(timeoutMs)
			return ok('ok')
		}
		await checkPythonRuntime(runtime, { runner })
		await checkPythonRuntime(runtime, { runner, timeoutMs: 7 })
		expect(seen).toEqual([IMPORT_TIMEOUT_MS, 7])
		expect(IMPORT_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000)
	})

	it('reports a timeout, an import failure and a start failure in plain reasons', async () => {
		const runtime = await load(fakeRuntime(join(scratch, 'bad'), '1.0.0'))
		const answer =
			(run: PythonRun): PythonRunner =>
			async () =>
				run
		expect(
			await checkPythonRuntime(runtime, {
				runner: answer({ code: null, stdout: '', stderr: '', timedOut: true }),
			}),
		).toMatchObject({ ok: false, reason: 'timeout' })
		expect(
			await checkPythonRuntime(runtime, {
				runner: answer({
					code: 1,
					stdout: '',
					stderr: 'ModuleNotFoundError: pandas',
					timedOut: false,
				}),
			}),
		).toMatchObject({ ok: false, reason: 'import' })
		expect(
			await checkPythonRuntime(runtime, {
				runner: answer({
					code: null,
					stdout: '',
					stderr: '',
					timedOut: false,
					startError: 'EACCES',
				}),
			}),
		).toMatchObject({ ok: false, reason: 'start' })
	})

	it('reports a missing interpreter', async () => {
		const runtime = await load(fakeRuntime(join(scratch, 'gone'), '1.0.0'))
		rmSync(runtime.interpreter)
		expect(await checkPythonRuntime(runtime)).toMatchObject({ ok: false, reason: 'missing' })
	})

	it('does not report a runtime before it has been looked for', () => {
		expect(presentPythonRuntime()).toBeUndefined()
	})
})

describe('the runtime state', () => {
	// The state is read for the machine the process runs on, not an injected one.
	const host = { platform: `${process.platform}-${process.arch}` }

	it('is present as soon as its folder has been found, without any process running', async () => {
		const marker = join(scratch, 'ran')
		const root = fakeRuntime(join(scratch, 'state'), '1.0.0', `echo ran >> "${marker}"`, host)
		const saved = process.env.NAMZU_PYTHON_RUNTIME
		const savedHome = process.env.HOME
		process.env.NAMZU_PYTHON_RUNTIME = root
		process.env.HOME = join(scratch, 'home')
		try {
			clearPythonRuntimeCache()
			expect(foundPythonRuntime()).toBeUndefined()
			await startPythonRuntimeCheck()
			expect(foundPythonRuntime()?.root).toBe(root)
			expect(presentPythonRuntime()?.runtimeVersion).toBe('1.0.0')
			expect(healthyPythonRuntime()?.runtimeVersion).toBe('1.0.0')
			expect(existsSync(marker)).toBe(false)
		} finally {
			if (saved === undefined) Reflect.deleteProperty(process.env, 'NAMZU_PYTHON_RUNTIME')
			else process.env.NAMZU_PYTHON_RUNTIME = saved
			process.env.HOME = savedHome
			clearPythonRuntimeCache()
		}
	})

	it('is present even when the interpreter would fail: nothing gates on running it', async () => {
		const root = fakeRuntime(join(scratch, 'broken'), '1.0.0', 'exit 1', host)
		const saved = process.env.NAMZU_PYTHON_RUNTIME
		process.env.NAMZU_PYTHON_RUNTIME = root
		try {
			clearPythonRuntimeCache()
			await startPythonRuntimeCheck()
			expect(presentPythonRuntime()).toBeDefined()
		} finally {
			if (saved === undefined) Reflect.deleteProperty(process.env, 'NAMZU_PYTHON_RUNTIME')
			else process.env.NAMZU_PYTHON_RUNTIME = saved
			clearPythonRuntimeCache()
		}
	})

	it('is absent when the folder is not there', async () => {
		const saved = process.env.NAMZU_PYTHON_RUNTIME
		const savedHome = process.env.HOME
		process.env.NAMZU_PYTHON_RUNTIME = join(scratch, 'nothing')
		process.env.HOME = join(scratch, 'home')
		try {
			clearPythonRuntimeCache()
			await startPythonRuntimeCheck()
			expect(presentPythonRuntime()).toBeUndefined()
		} finally {
			if (saved === undefined) Reflect.deleteProperty(process.env, 'NAMZU_PYTHON_RUNTIME')
			else process.env.NAMZU_PYTHON_RUNTIME = saved
			process.env.HOME = savedHome
			clearPythonRuntimeCache()
		}
	})
})
