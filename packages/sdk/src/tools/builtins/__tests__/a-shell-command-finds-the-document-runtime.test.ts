import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPythonLayerCache } from '../../../runtime/python-env.js'
import { clearPythonRuntimeCache } from '../../../runtime/python-runtime.js'
import {
	resetPythonRuntimeState,
	settledPythonLayer,
	startPythonRuntimeCheck,
} from '../../../runtime/python-state.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { BashTool } from '../bash.js'

let scratch: string
beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'namzu-bash-pyrt-'))
	resetPythonRuntimeState()
	clearPythonRuntimeCache()
	clearPythonLayerCache()
})
afterEach(() => {
	vi.unstubAllEnvs()
	resetPythonRuntimeState()
	clearPythonRuntimeCache()
	rmSync(scratch, { recursive: true, force: true })
})

function context(): ToolContext {
	return { workingDirectory: scratch, env: {}, report: () => undefined } as unknown as ToolContext
}

describe.skipIf(process.platform === 'win32')('a shell command and the document runtime', () => {
	it('runs the runtime first on PATH, with its settings, and leaves the engine alone', async () => {
		const root = join(scratch, 'rt')
		mkdirSync(join(root, 'python', 'bin'), { recursive: true })
		const interpreter = join(root, 'python', 'bin', 'python3')
		writeFileSync(interpreter, '#!/bin/sh\necho ok\n')
		chmodSync(interpreter, 0o755)
		writeFileSync(
			join(root, 'runtime.json'),
			JSON.stringify({
				schema: 1,
				runtimeVersion: '1.0.0',
				pythonVersion: '3.12.14',
				platform: `${process.platform}-${process.arch}`,
				interpreter: 'python/bin/python3',
			}),
		)
		vi.stubEnv('NAMZU_PYTHON_RUNTIME', root)
		vi.stubEnv('HOME', join(scratch, 'home'))
		vi.stubEnv('PYTHONPATH', '/somewhere/else')
		const before = process.env.PATH

		await startPythonRuntimeCheck()
		const result = await BashTool.execute(
			{ command: 'echo "$PATH|$NAMZU_PYTHON_RUNTIME|$PYTHONUTF8|[$PYTHONPATH]"', timeout: 10_000 },
			context(),
		)

		expect(result.success).toBe(true)
		const [path, runtime, utf8, pythonPath] = String(result.output)
			.replace(/^STDOUT:\n/, '')
			.trim()
			.split('|')
		expect(path?.startsWith(`${join(root, 'python', 'bin')}:`)).toBe(true)
		expect(runtime).toBe(root)
		expect(utf8).toBe('1')
		expect(pythonPath).toBe('[]')
		expect(process.env.PATH).toBe(before)
		expect(process.env.PYTHONPATH).toBe('/somewhere/else')
	})

	it('puts a present runtime on PATH without starting it, and a command that does not use pip makes no layer', async () => {
		const root = join(scratch, 'broken')
		mkdirSync(join(root, 'python', 'bin'), { recursive: true })
		const interpreter = join(root, 'python', 'bin', 'python3')
		const ran = join(scratch, 'ran')
		// Anything that starts this program leaves a mark; nothing may.
		writeFileSync(interpreter, `#!/bin/sh\necho started >> "${ran}"\nexit 1\n`)
		chmodSync(interpreter, 0o755)
		writeFileSync(
			join(root, 'runtime.json'),
			JSON.stringify({
				schema: 1,
				runtimeVersion: '1.0.0',
				pythonVersion: '3.12.14',
				platform: `${process.platform}-${process.arch}`,
				interpreter: 'python/bin/python3',
			}),
		)
		const home = join(scratch, 'home')
		vi.stubEnv('NAMZU_PYTHON_RUNTIME', root)
		vi.stubEnv('HOME', home)
		vi.stubEnv('NAMZU_PYTHON_ENV_DIR', '')

		const result = await BashTool.execute({ command: 'echo "$PATH"', timeout: 10_000 }, context())

		expect(
			String(result.output)
				.replace(/^STDOUT:\n/, '')
				.trim()
				.startsWith(`${join(root, 'python', 'bin')}:`),
		).toBe(true)
		expect(existsSync(ran)).toBe(false)
		expect(existsSync(join(home, '.namzu', 'runtimes', 'python-env'))).toBe(false)
	})

	it('puts the writable layer in front of the base, and a pip command waits for it', async () => {
		const root = join(scratch, 'layered')
		mkdirSync(join(root, 'python', 'bin'), { recursive: true })
		const interpreter = join(root, 'python', 'bin', 'python3')
		// Answers the import check, makes a layer for `-m venv`, and says a version for `-m pip`.
		writeFileSync(
			interpreter,
			[
				'#!/bin/sh',
				'[ "$1" = "-I" ] && shift',
				'[ "$1" = "-B" ] && shift',
				'if [ "$1" = "-c" ]; then echo ok; exit 0; fi',
				'if [ "$2" = "venv" ]; then for last; do :; done; mkdir -p "$last/bin"; cp "$0" "$last/bin/python"; exit 0; fi',
				'echo pip 24',
				'',
			].join('\n'),
		)
		chmodSync(interpreter, 0o755)
		writeFileSync(
			join(root, 'runtime.json'),
			JSON.stringify({
				schema: 1,
				runtimeVersion: '1.0.0',
				pythonVersion: '3.12.14',
				platform: `${process.platform}-${process.arch}`,
				interpreter: 'python/bin/python3',
			}),
		)
		const home = join(scratch, 'home')
		vi.stubEnv('NAMZU_PYTHON_RUNTIME', root)
		vi.stubEnv('HOME', home)
		vi.stubEnv('NAMZU_PYTHON_ENV_DIR', '')

		await startPythonRuntimeCheck()
		const layer = join(home, '.namzu', 'runtimes', 'python-env', '1.0.0')
		const result = await BashTool.execute(
			{
				command: 'echo "$PATH|$VIRTUAL_ENV|$PIP_DISABLE_PIP_VERSION_CHECK" # pip',
				timeout: 10_000,
			},
			context(),
		)
		expect((await settledPythonLayer())?.root).toBe(layer)
		const [path, venv, check] = String(result.output)
			.replace(/^STDOUT:\n/, '')
			.trim()
			.split('|')
		expect(path?.startsWith(`${join(layer, 'bin')}:${join(root, 'python', 'bin')}:`)).toBe(true)
		expect(venv).toBe(layer)
		expect(check).toBe('1')
	})
})
