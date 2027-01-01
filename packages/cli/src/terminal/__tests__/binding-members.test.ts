import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * `endOutputReader` and `closeConsoleInput` reach past the binding's public face. A version that
 * renamed one of these would bring the leaks back with nothing failing: the optional chain finds
 * nothing and does nothing. The binding's own files are read; no terminal is started.
 */
const MEMBERS = [
	['windowsTerminal.js', 'WindowsTerminal._agent', /\b_?this\._agent = new /],
	['windowsPtyAgent.js', 'WindowsPtyAgent.inSocket', /\.prototype, "inSocket", \{\s*get:/],
	['windowsPtyAgent.js', 'WindowsPtyAgent._conoutSocketWorker', /\b_?this\._conoutSocketWorker = /],
	['windowsConoutConnection.js', 'ConoutConnection.dispose', /\.prototype\.dispose = function/],
] as const

const requireFromCli = createRequire(import.meta.url)

const missing = (lib: string) =>
	MEMBERS.filter(([file, , defined]) => !defined.test(readFileSync(join(lib, file), 'utf8'))).map(
		([, name]) => name,
	)

/**
 * The first binding's Windows files are installed on Windows alone, so elsewhere its version stands
 * for them. Before moving it, look for the members above in the new version's Windows files.
 */
const READ_ON_WINDOWS = '1.2.0-beta.18'

describe('what the terminal host reaches for inside the binding', () => {
	it('is there in the fallback binding, whose Windows files every system has', () => {
		const manifest = requireFromCli.resolve('node-pty/package.json')
		expect(missing(join(dirname(manifest), 'lib'))).toEqual([])
	})

	it('was looked for in the installed version of the first binding', () => {
		const main = requireFromCli.resolve('@lydell/node-pty')
		const manifest = JSON.parse(readFileSync(join(dirname(main), 'package.json'), 'utf8')) as {
			version: string
		}
		expect(manifest.version).toBe(READ_ON_WINDOWS)
	})

	it.runIf(process.platform === 'win32')('is there in the binding Windows loads', () => {
		const main = createRequire(requireFromCli.resolve('@lydell/node-pty'))
		const entry = main.resolve(`@lydell/node-pty-win32-${process.arch}`)
		expect(missing(dirname(entry))).toEqual([])
	})
})
