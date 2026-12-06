import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkPythonRuntime, clearPythonHealthCache } from './python-health.js'
import {
	clearPythonRuntimeCache,
	compareRuntimeVersions,
	findPythonRuntime,
} from './python-runtime.js'
import { healthyPythonRuntime, resetPythonRuntimeState } from './python-state.js'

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

	it('passes when the check prints ok, and caches in memory and on disk', async () => {
		const root = fakeRuntime(join(scratch, 'ok'), '1.0.0', `echo ran >> "${scratch}/runs"; echo ok`)
		const runtime = await load(root)
		const home = join(scratch, 'home')
		expect((await checkPythonRuntime(runtime, { home })).ok).toBe(true)
		await checkPythonRuntime(runtime, { home })
		clearPythonHealthCache()
		await checkPythonRuntime(runtime, { home })
		const runs = (await import('node:fs')).readFileSync(join(scratch, 'runs'), 'utf8')
		expect(runs.trim().split('\n')).toHaveLength(1)
		expect((await import('node:fs')).existsSync(join(root, '.health.json'))).toBe(true)
	})

	it('re-runs after 24 hours', async () => {
		const root = fakeRuntime(join(scratch, 'ok'), '1.0.0', `echo ran >> "${scratch}/runs"; echo ok`)
		const runtime = await load(root)
		const home = join(scratch, 'home')
		let now = Date.parse('2026-12-06T00:00:00Z')
		await checkPythonRuntime(runtime, { home, now: () => now })
		clearPythonHealthCache()
		now += 25 * 60 * 60 * 1000
		await checkPythonRuntime(runtime, { home, now: () => now })
		const runs = (await import('node:fs')).readFileSync(join(scratch, 'runs'), 'utf8')
		expect(runs.trim().split('\n')).toHaveLength(2)
	})

	it('reports an import failure and does not cache it on disk', async () => {
		const root = fakeRuntime(
			join(scratch, 'bad'),
			'1.0.0',
			'echo "ModuleNotFoundError: openpyxl" >&2; exit 1',
		)
		const result = await checkPythonRuntime(await load(root), { home: join(scratch, 'home') })
		expect(result).toMatchObject({ ok: false, reason: 'import' })
		expect((await import('node:fs')).existsSync(join(root, '.health.json'))).toBe(false)
	})

	it('reports a missing interpreter', async () => {
		const root = fakeRuntime(join(scratch, 'gone'), '1.0.0')
		const runtime = await load(root)
		rmSync(runtime.interpreter)
		expect(
			await checkPythonRuntime(runtime, { home: join(scratch, 'home'), fresh: true }),
		).toMatchObject({
			ok: false,
			reason: 'missing',
		})
	})

	it('does not call the runtime healthy before the check has run', () => {
		expect(healthyPythonRuntime()).toBeUndefined()
	})
})

describe('the runtime state', () => {
	it('is found and healthy only after the background check has run', async () => {
		const root = fakeRuntime(join(scratch, 'state'), '1.0.0')
		const saved = process.env.NAMZU_PYTHON_RUNTIME
		const savedHome = process.env.HOME
		process.env.NAMZU_PYTHON_RUNTIME = root
		process.env.HOME = join(scratch, 'home')
		try {
			const { startPythonRuntimeCheck, foundPythonRuntime } = await import('./python-state.js')
			clearPythonRuntimeCache()
			expect(foundPythonRuntime()).toBeUndefined()
			await startPythonRuntimeCheck()
			expect(foundPythonRuntime()?.root).toBe(root)
			expect(healthyPythonRuntime()?.runtimeVersion).toBe('1.0.0')
		} finally {
			if (saved === undefined) process.env.NAMZU_PYTHON_RUNTIME = undefined
			else process.env.NAMZU_PYTHON_RUNTIME = saved
			process.env.HOME = savedHome
			clearPythonRuntimeCache()
		}
	})
})
