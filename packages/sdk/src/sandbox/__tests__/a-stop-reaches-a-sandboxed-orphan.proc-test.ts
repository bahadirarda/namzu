import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, it } from 'vitest'

import { running } from '../../__fixtures__/process-running.js'
import { NOOP_LOGGER } from '../../utils/log/create-logger.js'
import { LocalSandboxProvider } from '../provider/local.js'

/**
 * A command run in the sandbox that started a program in a session of its own is
 * still stopped whole. Where that program's parent has ended, nothing but the
 * mark in its environment names it on macOS. The mark is set on every level of
 * confinement, so these hold on a machine that offers none too.
 */

describe.skipIf(process.platform !== 'darwin')('stopping a sandbox command on macOS', () => {
	it('ends a program that left its group and lost its parent', async () => {
		const sandbox = await new LocalSandboxProvider(NOOP_LOGGER).create()
		const stop = new AbortController()
		let daemon = 0
		let call: Promise<unknown> | undefined
		const script = (name: string, lines: string[]) =>
			writeFileSync(join(sandbox.rootDir, name), lines.join('\n'))
		try {
			// Each long-running script ends by itself if a failing test leaves it.
			const stays = 'setTimeout(() => process.exit(0), 45000)'
			script('daemon.cjs', [
				"require('node:fs').writeFileSync('daemon.pid', String(process.pid))",
				stays,
			])
			script('middle.cjs', [
				"require('node:child_process').spawn(process.execPath, ['daemon.cjs'], { detached: true, stdio: 'ignore' }).unref()",
			])
			script('command.cjs', [
				"const fs = require('node:fs')",
				"require('node:child_process').spawn(process.execPath, ['middle.cjs'], { stdio: 'ignore' }).on('exit', () => fs.writeFileSync('orphaned', '1'))",
				stays,
			])

			call = sandbox.exec(process.execPath, ['command.cjs'], { signal: stop.signal })
			const file = join(sandbox.rootDir, 'daemon.pid')
			while (
				!existsSync(join(sandbox.rootDir, 'orphaned')) ||
				!existsSync(file) ||
				readFileSync(file, 'utf8') === ''
			)
				await sleep(20)
			daemon = Number(readFileSync(file, 'utf8'))

			stop.abort(new Error('stopped'))
			await call.catch(() => {})
			while (running(daemon)) await sleep(20)
		} finally {
			stop.abort()
			await Promise.resolve(call).catch(() => {})
			if (daemon && running(daemon)) process.kill(daemon, 'SIGKILL')
			await sandbox.destroy()
		}
	}, 30_000)

	it('forces a detached one that ignored the request to end a background command', async () => {
		const sandbox = await new LocalSandboxProvider(NOOP_LOGGER).create()
		let worker = 0
		const script = (name: string, lines: string[]) =>
			writeFileSync(join(sandbox.rootDir, name), lines.join('\n'))
		try {
			script('worker.cjs', [
				"process.on('SIGTERM', () => {})",
				"require('node:fs').writeFileSync('worker.pid', String(process.pid))",
				'setTimeout(() => process.exit(0), 45000)',
			])
			script('command.cjs', [
				"require('node:child_process').spawn(process.execPath, ['worker.cjs'], { detached: true, stdio: 'ignore' })",
				'setTimeout(() => process.exit(0), 45000)',
			])
			const job = sandbox.spawnDetached?.(process.execPath, ['command.cjs'])
			if (!job) throw new Error('the local sandbox runs background commands')
			const ended = new Promise((resolve) => job.child.once('close', resolve))
			const file = join(sandbox.rootDir, 'worker.pid')
			while (!existsSync(file) || readFileSync(file, 'utf8') === '') await sleep(20)
			worker = Number(readFileSync(file, 'utf8'))

			job.kill('SIGTERM')
			await ended
			while (running(worker)) await sleep(20)
		} finally {
			if (worker && running(worker)) process.kill(worker, 'SIGKILL')
			await sandbox.destroy()
		}
	}, 30_000)
})
