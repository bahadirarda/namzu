import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PythonRuntime } from './python-runtime.js'

/**
 * The layer's marker is written again once earlier additions are back. Someone
 * reading it at that moment must still find a whole one: a layer whose marker
 * reads as nothing is emptied and made again, with what was installed into it.
 */

const held = vi.hoisted(() => ({
	release: () => {},
	reached: () => {},
	gate: undefined as Promise<void> | undefined,
}))

vi.mock('node:fs/promises', async (importOriginal) => {
	const real = await importOriginal<typeof import('node:fs/promises')>()
	return {
		...real,
		// A write stopped half-way: the file is opened and emptied, the body not yet there.
		writeFile: async (...args: Parameters<typeof real.writeFile>) => {
			if (held.gate && String(args[1]).includes('"restored":true')) {
				await real.writeFile(args[0], '')
				held.reached()
				await held.gate
			}
			return real.writeFile(...args)
		},
	}
})

/** Answers the calls the layer makes: `-m venv`, `-m pip --version`. */
const STAND_IN = `#!/bin/sh
[ "$1" = "-I" ] && shift
if [ "$2" = "venv" ]; then
	for last; do :; done
	echo "venv" >> "$STAND_IN_LOG"
	mkdir -p "$last/bin"
	cp "$0" "$last/bin/python"
	chmod +x "$last/bin/python"
fi
exit 0
`

let scratch: string
/** Loaded after the suite's setup, so the writes above are the ones it makes. */
let env: typeof import('./python-env.js')

afterEach(() => {
	held.release()
	held.gate = undefined
	env.clearPythonLayerCache()
	rmSync(scratch, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('a layer whose marker is being rewritten', () => {
	it('is still taken for made, and not emptied and made again', async () => {
		vi.resetModules()
		env = await import('./python-env.js')
		scratch = mkdtempSync(join(tmpdir(), 'namzu-pyenv-marker-'))
		const log = join(scratch, 'log.txt')
		writeFileSync(log, '')
		const bin = join(scratch, 'base', 'python', 'bin')
		mkdirSync(bin, { recursive: true })
		const interpreter = join(bin, 'python3')
		writeFileSync(interpreter, STAND_IN)
		chmodSync(interpreter, 0o755)
		const base: PythonRuntime = {
			root: join(scratch, 'base'),
			interpreter,
			binDir: bin,
			runtimeVersion: '1.0.0',
			pythonVersion: '3.12.14',
			source: 'env',
		}
		const options = {
			env: { PATH: process.env.PATH ?? '/usr/bin:/bin', STAND_IN_LOG: log },
			home: join(scratch, 'home'),
		}
		let open!: () => void
		held.gate = new Promise<void>((resolve) => {
			open = resolve
		})
		held.release = open
		const half = new Promise<void>((resolve) => {
			held.reached = resolve
		})

		const layer = await env.ensurePythonLayer(base, options)
		expect(layer).toBeDefined()
		await half
		const restored = env.pythonLayerRestored(base, options)
		// Another process of the same computer looks now: it has no memory of the layer.
		env.clearPythonLayerCache()
		await env.ensurePythonLayer(base, options)
		// It starts a reinstall of its own, which must be over before the folder goes.
		const again = env.pythonLayerRestored(base, options)

		expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['venv'])
		open()
		await Promise.all([restored, again])
	})
})
