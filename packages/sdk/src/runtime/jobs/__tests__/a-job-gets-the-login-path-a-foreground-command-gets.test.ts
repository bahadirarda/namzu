import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { resetLoginPathForTesting, startLoginPathRead } from '../../../utils/login-path.js'
import { type MonitorEvent, BackgroundJobRegistry } from '../registry.js'

/**
 * A background job and a monitor are shells like a foreground `bash` call: the
 * person's login PATH (version managers, Homebrew) reaches them too, through the
 * one function both build their environment with (`tools/shell-env.ts`).
 */

const posix = process.platform !== 'win32'
const dirs: string[] = []

/** A login shell stand-in that adds one folder to PATH before it runs the read's `-c` text. */
function fakeLoginShell(folder: string): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-job-login-path-'))
	dirs.push(dir)
	const file = join(dir, 'fakeshell')
	writeFileSync(file, `#!/bin/sh\nexport PATH="${folder}:$PATH"\neval "$4"\n`)
	chmodSync(file, 0o755)
	return file
}

afterEach(() => {
	resetLoginPathForTesting()
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe.skipIf(!posix)('the login PATH in a background job', () => {
	it('reaches a job started through the registry', async () => {
		await startLoginPathRead({
			env: { SHELL: fakeLoginShell('/opt/namzu-fake-shims'), PATH: '/usr/bin:/bin' },
		})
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
		await startLoginPathRead({
			env: { SHELL: fakeLoginShell('/opt/namzu-fake-shims'), PATH: '/usr/bin:/bin' },
		})
		const registry = new BackgroundJobRegistry()
		const events: MonitorEvent[] = []
		registry.onMonitorEvent((event) => events.push(event))
		const job = registry.start({
			owner: 'o',
			command: 'echo "$PATH"',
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
