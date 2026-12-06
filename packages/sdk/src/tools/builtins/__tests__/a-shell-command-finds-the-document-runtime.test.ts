import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPythonRuntimeCache } from '../../../runtime/python-runtime.js'
import { resetPythonRuntimeState, startPythonRuntimeCheck } from '../../../runtime/python-state.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { BashTool } from '../bash.js'

let scratch: string
beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'namzu-bash-pyrt-'))
	resetPythonRuntimeState()
	clearPythonRuntimeCache()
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

	it('leaves a runtime that fails its import check off PATH', async () => {
		const root = join(scratch, 'broken')
		mkdirSync(join(root, 'python', 'bin'), { recursive: true })
		const interpreter = join(root, 'python', 'bin', 'python3')
		writeFileSync(interpreter, '#!/bin/sh\necho broken >&2\nexit 1\n')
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

		await startPythonRuntimeCheck()
		const result = await BashTool.execute(
			{ command: 'echo "$PATH|$PYTHONUTF8"', timeout: 10_000 },
			context(),
		)

		const [path, utf8] = String(result.output)
			.replace(/^STDOUT:\n/, '')
			.trim()
			.split('|')
		expect(path?.startsWith(join(root, 'python', 'bin'))).toBe(false)
		expect(utf8).toBe('')
	})
})
