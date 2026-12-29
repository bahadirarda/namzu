import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { waitForFile } from './shell-waits.js'
import { removeTempDirs } from './temp-dir.js'

const dirs: string[] = []
const processes: ReturnType<typeof spawn>[] = []
afterEach(async () => {
	for (const child of processes.splice(0)) child.kill('SIGKILL')
	await removeTempDirs(dirs)
	dirs.length = 0
})

async function folder(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'namzu-shell-waits-'))
	dirs.push(dir)
	return dir
}

/** A process standing in for a test run: it lives until it is killed. */
function testRun(): ReturnType<typeof spawn> & { pid: number } {
	const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], {
		stdio: ['pipe', 'ignore', 'ignore'],
	})
	processes.push(child)
	return child as ReturnType<typeof spawn> & { pid: number }
}

function shell(command: string) {
	const child = spawn('/bin/sh', ['-c', command], { stdio: ['ignore', 'pipe', 'ignore'] })
	processes.push(child)
	const said = once(child.stdout as NodeJS.EventEmitter, 'data')
	const ended = once(child, 'exit').then(([code]) => code as number | null)
	return { said, ended }
}

describe.skipIf(process.platform === 'win32')('a shell loop a test releases', () => {
	it('goes on when the test releases it', async () => {
		const dir = await folder()
		const held = shell(`echo waiting; ${waitForFile(join(dir, 'go'), dir)}`)
		await held.said
		await writeFile(join(dir, 'go'), '')
		expect(await held.ended).toBe(0)
	})

	it('ends when the test run is killed and no clean-up ran', async () => {
		const dir = await folder()
		const run = testRun()
		const held = shell(`echo waiting; ${waitForFile(join(dir, 'go'), dir, run.pid)}`)
		await held.said
		const gone = once(run, 'exit')
		run.kill('SIGKILL')
		await gone
		expect(await held.ended).toBe(1)
	})

	it('ends when its folder is gone', async () => {
		const dir = await folder()
		const held = shell(`echo waiting; ${waitForFile(join(dir, 'go'), dir)}`)
		await held.said
		await removeTempDirs([dir])
		expect(await held.ended).toBe(1)
	})
})
