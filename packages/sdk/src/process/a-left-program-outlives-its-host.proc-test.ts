import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../__fixtures__/temp-dir.js'

/**
 * A program a command left running goes on writing after the process that ran the command has
 * ended. Its pipe needs a reader that outlives the host: with none, its next line ends it.
 */

const DRAIN = new URL('../../dist/process/exit-drain.js', import.meta.url).pathname

const dirs: string[] = []
const started: number[] = []
afterEach(async () => {
	for (const pid of started.splice(0)) {
		try {
			process.kill(pid, 'SIGKILL')
		} catch {
			// gone already
		}
	}
	await removeTempDirs(dirs)
	dirs.length = 0
})

/** Prints a line each time it is asked, and says in a file whether the line went out. */
const WRITER = `
	const { writeFileSync } = require('node:fs')
	const { join } = require('node:path')
	const say = (name) => writeFileSync(join(process.argv[2], name), '')
	process.stdout.on('error', () => say('failed'))
	process.on('SIGUSR1', () => process.stdout.write('later\\n', (error) => say(error ? 'failed' : 'wrote')))
	process.stdout.write('ready\\n')
	setTimeout(() => process.exit(0), 45_000)
`

/** Waits for a file another process writes; the test's own time limit is the only one. */
async function appears(dir: string, ...names: string[]): Promise<string> {
	for (;;) {
		const found = names.find((name) => existsSync(join(dir, name)))
		if (found) return found
		await new Promise((resolve) => setImmediate(resolve))
	}
}

describe.skipIf(process.platform === 'win32')('a program left running', () => {
	it('can still write after its host has ended', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'namzu-left-'))
		dirs.push(dir)
		const writer = join(dir, 'writer.cjs')
		await writeFile(writer, WRITER)
		const host = `
			const { spawn } = require('node:child_process')
			const { writeFileSync } = require('node:fs')
			import(${JSON.stringify(DRAIN)}).then(({ keepDraining }) => {
				const child = spawn(process.execPath, [${JSON.stringify(writer)}, ${JSON.stringify(dir)}], {
					stdio: ['ignore', 'pipe', 'ignore'],
					detached: true,
				})
				writeFileSync(${JSON.stringify(join(dir, 'pid'))}, String(child.pid))
				child.unref()
				child.stdout.once('data', () => {
					child.stdout.removeAllListeners('data')
					keepDraining(child.stdout)
				})
			})
		`
		const running = spawn(process.execPath, ['-e', host], { stdio: 'ignore' })
		const code = await new Promise((resolve) => running.once('close', resolve))
		expect(code).toBe(0)
		const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'))
		started.push(pid)

		process.kill(pid, 'SIGUSR1')

		expect(await appears(dir, 'wrote', 'failed')).toBe('wrote')
	}, 30_000)
})
