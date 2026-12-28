import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'

import { running } from '../../../__fixtures__/process-running.js'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { BackgroundJobRegistry } from '../registry.js'

/**
 * Stopping a job also stops what it started in a session of its own.
 *
 * The process group is the job, and `setsid` leaves it: a descendant that
 * starts a new session has no group to signal, so the group kill used to leave
 * it running with nothing that could name it. The shell is tagged through its
 * environment, which every descendant inherits however it was started, and the
 * kill signals whatever carries the tag. Real processes, because a mock proves
 * only that a call was made.
 */

/** Gone, or a zombie waiting to be reaped: either way it is not running. */
function stopped(pid: number): boolean {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, 'utf-8')
		return stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')
	} catch {
		return true
	}
}

function withMarker(marker: string): number[] {
	const found: number[] = []
	for (const entry of readdirSync('/proc')) {
		if (!/^\d+$/.test(entry)) continue
		try {
			const cmdline = readFileSync(`/proc/${entry}/cmdline`, 'utf-8').replaceAll('\0', ' ')
			if (cmdline.includes(marker)) found.push(Number(entry))
		} catch {
			// gone between the listing and the read
		}
	}
	return found
}

describe.skipIf(process.platform !== 'linux')(
	'a killed job leaves nothing in a session of its own',
	() => {
		it('stops a setsid descendant along with the group', async () => {
			const registry = new BackgroundJobRegistry()
			const marker = 'sleep 7203'
			const job = registry.start({
				owner: 'o',
				command: `setsid ${marker} & ${marker}`,
				workingDirectory: process.cwd(),
			})
			await registry.awaitStarted(job.id)
			// Both sleeps exist once the shell has forked them; wait for the event.
			while (withMarker(marker).filter((pid) => !stopped(pid)).length < 2) {
				await new Promise((resolve) => setImmediate(resolve))
			}
			const pids = withMarker(marker)

			await registry.kill(job.id)

			for (const pid of pids)
				while (!stopped(pid)) await new Promise((resolve) => setImmediate(resolve))
			expect(pids.every(stopped)).toBe(true)
		}, 30_000)
	},
)

const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`

describe.skipIf(process.platform !== 'darwin' && process.platform !== 'linux')(
	'a stopped job and a program that ignores the request to end',
	() => {
		it('is forced, also when it left the group and closed its output', async () => {
			const dir = mkdtempSync(join(tmpdir(), 'namzu-job-stubborn-'))
			const registry = new BackgroundJobRegistry()
			let pid = 0
			try {
				writeFileSync(
					join(dir, 'leaf.cjs'),
					[
						"process.on('SIGTERM', () => {})",
						"require('node:fs').writeFileSync('leaf.pid', String(process.pid))",
						// Ends by itself if a failing test leaves it.
						'setTimeout(() => process.exit(0), 45000)',
					].join('\n'),
				)
				writeFileSync(
					join(dir, 'parent.cjs'),
					[
						"require('node:child_process').spawn(process.execPath, ['leaf.cjs'], { detached: true, stdio: 'ignore' })",
						'setTimeout(() => process.exit(0), 45000)',
					].join('\n'),
				)
				const job = registry.start({
					owner: 'o',
					command: `${quote(process.execPath)} parent.cjs; true`,
					workingDirectory: dir,
				})
				const file = join(dir, 'leaf.pid')
				while (!existsSync(file) || readFileSync(file, 'utf8') === '') await sleep(20)
				pid = Number(readFileSync(file, 'utf8'))

				await registry.kill(job.id)

				while (running(pid)) await sleep(20)
			} finally {
				if (pid && running(pid)) process.kill(pid, 'SIGKILL')
				removeTempDir(dir)
			}
		}, 30_000)

		it('is forced, also when it stayed in the group and closed its output', async () => {
			const dir = mkdtempSync(join(tmpdir(), 'namzu-job-deaf-'))
			const registry = new BackgroundJobRegistry()
			const file = join(dir, 'worker.pid')
			let pid = 0
			try {
				writeFileSync(
					join(dir, 'worker.cjs'),
					[
						"process.on('SIGTERM', () => {})",
						"require('node:fs').writeFileSync('worker.pid', String(process.pid))",
						'setTimeout(() => process.exit(0), 45000)',
					].join('\n'),
				)
				const job = registry.start({
					owner: 'o',
					command: `${quote(process.execPath)} worker.cjs >/dev/null 2>&1 & sleep 45`,
					workingDirectory: dir,
				})
				while (!existsSync(file) || readFileSync(file, 'utf8') === '') await sleep(20)
				pid = Number(readFileSync(file, 'utf8'))

				// The shell ends and the pipes close at once; the worker holds neither.
				await registry.kill(job.id)

				while (running(pid)) await sleep(20)
			} finally {
				if (pid && running(pid)) process.kill(pid, 'SIGKILL')
				removeTempDir(dir)
			}
		}, 30_000)

		it('lets one of the group that closed its output finish what it does on the request', async () => {
			const dir = mkdtempSync(join(tmpdir(), 'namzu-job-flush-'))
			const registry = new BackgroundJobRegistry()
			const path = (name: string) => join(dir, name)
			try {
				writeFileSync(
					path('worker.cjs'),
					[
						"const fs = require('node:fs')",
						// Told to end, it says so and finishes once the test has seen that.
						"process.on('SIGTERM', () => {",
						"  fs.writeFileSync('asked', '1')",
						"  setInterval(() => { if (fs.existsSync('go')) { fs.writeFileSync('flushed', '1'); process.exit(0) } }, 5)",
						'})',
						"fs.writeFileSync('ready', '1')",
						'setTimeout(() => process.exit(0), 45000)',
					].join('\n'),
				)
				const job = registry.start({
					owner: 'o',
					command: `${quote(process.execPath)} worker.cjs >/dev/null 2>&1 & sleep 45`,
					workingDirectory: dir,
				})
				while (!existsSync(path('ready'))) await sleep(20)

				const stopped = registry.kill(job.id)
				while (!existsSync(path('asked'))) await sleep(5)
				writeFileSync(path('go'), '1')
				await stopped

				expect(existsSync(path('flushed'))).toBe(true)
			} finally {
				removeTempDir(dir)
			}
		}, 30_000)
	},
)
