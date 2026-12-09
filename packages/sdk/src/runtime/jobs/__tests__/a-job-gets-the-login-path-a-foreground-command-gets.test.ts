import type { spawn as nodeSpawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'

import { resetLoginPathForTesting, startLoginPathRead } from '../../../utils/login-path.js'
import { BackgroundJobRegistry, type MonitorEvent } from '../registry.js'

/**
 * A background job and a monitor are shells like a foreground `bash` call: the
 * person's login PATH (version managers, Homebrew) reaches them too, through the
 * one function both build their environment with (`tools/shell-env.ts`).
 */

const posix = process.platform !== 'win32'

/**
 * A login shell stand-in that answers the read the way a shell with `folder` on
 * its PATH would, without starting a process. The read swallows a spawn that
 * fails (a loaded runner out of processes, a busy script file) and then adds
 * nothing, so a test that needs the answer must not depend on one more spawn
 * succeeding; the real shell read is the subject of `login-path.test.ts`.
 */
function fakeLoginRead(folder: string): { spawnImpl: typeof nodeSpawn; debug: string[] } {
	const debug: string[] = []
	const spawnImpl = ((_shell: string, args: readonly string[]) => {
		const script = args[args.length - 1] ?? ''
		const begin = /__NAMZU_PATH_BEGIN_\w+__/.exec(script)?.[0] ?? ''
		const end = /__NAMZU_PATH_END_\w+__/.exec(script)?.[0] ?? ''
		const child = new EventEmitter() as EventEmitter & {
			stdout: PassThrough
			pid: undefined
			kill: () => boolean
		}
		child.stdout = new PassThrough()
		child.pid = undefined
		child.kill = () => true
		queueMicrotask(() => child.stdout.write(`${begin}${folder}:/usr/bin:/bin${end}`))
		return child
	}) as unknown as typeof nodeSpawn
	return { spawnImpl, debug }
}

async function readFakeLoginPath(folder: string): Promise<void> {
	const { spawnImpl, debug } = fakeLoginRead(folder)
	await startLoginPathRead({
		env: { SHELL: '/bin/sh', PATH: '/usr/bin:/bin' },
		spawnImpl,
		debug: (message) => debug.push(message),
	})
	expect(debug).toEqual([])
}

afterEach(() => {
	resetLoginPathForTesting()
})

describe.skipIf(!posix)('the login PATH in a background job', () => {
	it('reaches a job started through the registry', async () => {
		await readFakeLoginPath('/opt/namzu-fake-shims')
		const registry = new BackgroundJobRegistry()
		const job = registry.start({
			owner: 'o',
			command: 'echo "$PATH"',
			workingDirectory: process.cwd(),
		})
		const ended = await registry.waitForExit(job.id)
		expect(ended.exitCode).toBe(0)
		expect(registry.read(job.id, {}).chunk).toContain('/opt/namzu-fake-shims')
	})

	it('reaches a monitor', async () => {
		await readFakeLoginPath('/opt/namzu-fake-shims')
		const registry = new BackgroundJobRegistry()
		const events: MonitorEvent[] = []
		registry.onMonitorEvent((event) => events.push(event))
		const job = registry.start({
			owner: 'o',
			// One folder per line: a monitor keeps only the first 500 characters of a line
			// (MONITOR_LINE_MAX_CHARS), and the login folders come after the ones the
			// command already had, so on a runner with a long PATH one `echo "$PATH"`
			// line is cut before they are reached.
			command: `echo "$PATH" | tr ':' '\\n'`,
			workingDirectory: process.cwd(),
			monitor: { description: 'path', timeoutMs: 60_000 },
		})
		await registry.waitForExit(job.id)
		expect(
			events
				.filter((event) => event.kind === 'output')
				.map((event) => event.text)
				.join('\n'),
		).toContain('/opt/namzu-fake-shims')
	})
})
