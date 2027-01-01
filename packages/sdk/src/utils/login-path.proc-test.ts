import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import {
	chmodSync,
	closeSync,
	createReadStream,
	mkdtempSync,
	openSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * A login shell that has not answered does not outlive the process that asked.
 *
 * The shell is started in a process group of its own, so nothing ends it when
 * its host goes: one whose startup or exit hooks hang stayed for hours. The
 * shell here holds a pipe to this test open, so the end of that pipe is the
 * event that every process of its group is gone. SIGKILL of the host runs no
 * code and is not covered.
 */

const MODULE = new URL('../../dist/utils/login-path.js', import.meta.url).href

const cleanups: Array<() => void> = []
afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

/** A host in the middle of a read, and the promise that its shell is gone. */
async function hostReading(extra = '') {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-login-host-'))
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
	const pipe = join(dir, 'held')
	execFileSync('mkfifo', [pipe])
	const shell = join(dir, 'fakeshell')
	writeFileSync(shell, `#!/bin/sh\nexec 9>'${pipe}'\necho $$ >&9\nwhile :; do sleep 1; done\n`)
	chmodSync(shell, 0o755)

	const held = createReadStream(pipe, 'utf8')
	const started = new Promise<number>((resolve) =>
		held.once('data', (chunk) => resolve(Number(String(chunk).trim()))),
	)
	const shellGone = new Promise<void>((resolve) => held.once('end', () => resolve()))
	const script = `
		import(${JSON.stringify(MODULE)}).then(({ readLoginPath }) => {
			${extra}
			readLoginPath({ env: { SHELL: ${JSON.stringify(shell)} }, timeoutMs: 600000 })
			process.stdin.on('data', () => process.exit(0))
		})
	`
	const host: ChildProcess = spawn(process.execPath, ['-e', script], {
		stdio: ['pipe', 'ignore', 'inherit'],
	})
	const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
		host.once('exit', (code, signal) => resolve({ code, signal })),
	)
	cleanups.push(() => {
		host.kill('SIGKILL')
		// Lets a reader that never got its writer go.
		closeSync(openSync(pipe, 'r+'))
	})
	const pid = await started
	cleanups.push(() => {
		try {
			process.kill(-pid, 'SIGKILL')
		} catch {
			// gone, as it should be
		}
	})
	return { host, ended, shellGone }
}

describe.skipIf(process.platform === 'win32')('a process that ends during the read', () => {
	it('takes the shell with it when it exits', async () => {
		const { host, ended, shellGone } = await hostReading()
		host.stdin?.write('go\n')
		expect(await ended).toEqual({ code: 0, signal: null })
		await shellGone
	}, 30_000)

	it.each(['SIGTERM', 'SIGHUP', 'SIGINT'] as const)(
		'takes the shell with it and still ends of %s',
		async (signal) => {
			const { host, ended, shellGone } = await hostReading()
			host.kill(signal)
			expect(await ended).toEqual({ code: null, signal })
			await shellGone
		},
		30_000,
	)

	it('still ends beside a listener that sends the signal again only when it is alone', async () => {
		const { host, ended, shellGone } = await hostReading(`
			const again = () => {
				process.removeListener('SIGTERM', again)
				if (process.listenerCount('SIGTERM') === 0) process.kill(process.pid, 'SIGTERM')
			}
			process.on('SIGTERM', again)
		`)
		host.kill('SIGTERM')
		expect(await ended).toEqual({ code: null, signal: 'SIGTERM' })
		await shellGone
	}, 30_000)

	it('leaves a signal to the host that answers it', async () => {
		const { host, ended, shellGone } = await hostReading(
			`process.on('SIGTERM', () => setImmediate(() => process.exit(7)))`,
		)
		host.kill('SIGTERM')
		expect(await ended).toEqual({ code: 7, signal: null })
		await shellGone
	}, 30_000)
})
