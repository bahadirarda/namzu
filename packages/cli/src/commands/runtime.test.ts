import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearPythonRuntimeCache } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type PythonAssets, RUNTIME_NOT_PUBLISHED } from '../runtime/python-assets.js'
import type { EnsurePythonOptions } from '../runtime/python-install.js'
import { renderRuntimeStatus } from '../runtime/status.js'
import { runRuntimeCommand } from './runtime.js'

let scratch: string
beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'namzu-runtime-cmd-'))
	vi.stubEnv('HOME', scratch)
	vi.stubEnv('USERPROFILE', scratch)
	vi.stubEnv('NAMZU_PYTHON_RUNTIME', '')
	vi.stubEnv('NAMZU_PYTHON_ENV_DIR', '')
	clearPythonRuntimeCache()
})
afterEach(() => {
	vi.unstubAllEnvs()
	clearPythonRuntimeCache()
	rmSync(scratch, { recursive: true, force: true })
})

// Stand-ins for the published figures, so that no test asks for the real files.
const archive = { file: 'python.tar.gz', bytes: 1, sha256: '0'.repeat(64) }
const STAND_IN: PythonAssets = {
	runtimeVersion: '1.0.0',
	base: 'https://downloads.invalid/runtime',
	platforms: { [`${process.platform}-${process.arch}`]: archive },
}

async function say(...args: string[]): Promise<{ code: number; text: string }> {
	return sayWith({}, ...args)
}

async function sayWith(
	install: EnsurePythonOptions,
	...args: string[]
): Promise<{ code: number; text: string }> {
	let text = ''
	const code = await runRuntimeCommand(
		args,
		(chunk) => {
			text += chunk
		},
		install,
	)
	return { code, text }
}

describe('namzu runtime', () => {
	it('says plainly that nothing is installed, and fails a setup that cannot download', async () => {
		const status = await say('status')
		expect(status.code).toBe(0)
		expect(status.text).toContain('Python: not installed')

		const asked: string[] = []
		const setup = await sayWith(
			{
				assets: STAND_IN,
				carriesOwnRuntime: () => false,
				fetch: async (url) => {
					asked.push(String(url))
					return new Response(null, { status: 404 })
				},
			},
			'setup',
		)
		// Setup could not set Python up, so it fails; status still exits 0 without one.
		expect(setup.code).toBe(1)
		expect(setup.text).toContain(
			'Python could not be set up: the download could not be completed (check the internet connection). Nothing was installed.',
		)
		expect(asked).toEqual(['https://downloads.invalid/runtime/python.tar.gz'])
	})

	it('fails a setup that has no download to ask for', async () => {
		const setup = await sayWith(
			{
				assets: { ...STAND_IN, base: undefined, platforms: {} },
				carriesOwnRuntime: () => false,
			},
			'setup',
		)
		expect(setup.code).toBe(1)
		expect(setup.text).toBe(`${RUNTIME_NOT_PUBLISHED}\n`)
	})

	it('shows the help for no verb and refuses an unknown one', async () => {
		expect((await say()).text).toContain('namzu runtime <status|setup>')
		const unknown = await say('remove-everything')
		expect(unknown.code).toBe(64)
	})

	describe.skipIf(process.platform === 'win32')('with a runtime in place', () => {
		function install(version: string): string {
			const root = join(scratch, '.namzu', 'runtimes', 'python', version)
			mkdirSync(join(root, 'python', 'bin'), { recursive: true })
			const interpreter = join(root, 'python', 'bin', 'python3')
			writeFileSync(interpreter, '#!/bin/sh\necho ok\n')
			chmodSync(interpreter, 0o755)
			writeFileSync(
				join(root, 'runtime.json'),
				JSON.stringify({
					schema: 1,
					runtimeVersion: version,
					pythonVersion: '3.12.14',
					platform: `${process.platform}-${process.arch}`,
					interpreter: 'python/bin/python3',
				}),
			)
			return root
		}

		it('reports where it was found, its version, that it runs, the layer and what was added', async () => {
			const root = install('1.0.0')
			const parent = join(scratch, '.namzu', 'runtimes', 'python-env')
			mkdirSync(parent, { recursive: true })
			writeFileSync(join(parent, 'added-requirements.txt'), 'six==1.16.0\n')

			const status = await say('status')
			expect(status.code).toBe(0)
			expect(status.text).toContain(`Found: ${root} (in your Namzu folder)`)
			expect(status.text).toContain('Version: 1.0.0 (Python 3.12.14)')
			expect(status.text).toContain('Healthy: yes')
			expect(status.text).toContain(`Added libraries go to: ${join(parent, '1.0.0')}`)
			expect(status.text).toContain('Added packages: 1 (six==1.16.0)')

			const json = JSON.parse((await say('status', '--json')).text)
			expect(json).toMatchObject({
				found: true,
				source: 'home',
				runtimeVersion: '1.0.0',
				healthy: true,
				added: ['six==1.16.0'],
			})

			const setup = await say('setup')
			expect(setup.text).toBe(`Python is already set up: ${root}\n`)
		})
	})

	it('words a runtime that does not run', () => {
		const text = renderRuntimeStatus({
			found: true,
			root: '/r',
			source: 'desktop',
			runtimeVersion: '1.0.0',
			pythonVersion: '3.12.14',
			healthy: false,
			problem: 'import: no module named numpy',
			added: [],
		})
		expect(text).toContain('Python: not working')
		expect(text).toContain('in the Namzu Desktop install')
		expect(text).toContain('Problem: import: no module named numpy')
		expect(text).toContain('Added packages: none')
	})
})
