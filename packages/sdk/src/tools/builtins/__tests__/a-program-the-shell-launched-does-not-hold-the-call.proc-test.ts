import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

import { execHostShell } from '../bash.js'

const posix = process.platform !== 'win32' && spawnSync('sh', ['-c', 'true']).status === 0

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch {
		return false
	}
}

const run = (command: string) =>
	execHostShell(command, {
		cwd: process.cwd(),
		timeout: 60_000,
		env: { ...process.env },
		maxBuffer: 1 << 20,
	})

// A real subprocess is the point: the call settles on the shell's exit while a
// child still owns the pipe ends. No clock is raced; a call that waited for the
// holder would run into the per-test timeout, raised past the holder's own
// 25 s life so a hang is reported as a hang, not as a slow machine.
describe.skipIf(!posix)('a program the shell launched and left running', () => {
	it('settles at the shell exit, says so, and leaves the program running', async () => {
		let pid = 0
		try {
			const result = await run('sleep 25 & echo "pid:$!"')
			pid = Number(/pid:(\d+)/u.exec(result.stdout)?.[1])
			expect(pid).toBeGreaterThan(0)
			expect(result.leftRunning).toBe(true)
			expect(alive(pid)).toBe(true)
		} finally {
			if (pid > 0 && alive(pid)) process.kill(pid, 'SIGKILL')
		}
	}, 40_000)

	it("keeps a failing shell's status and still reports the holder", async () => {
		let pid = 0
		try {
			const error = await run('sleep 25 & echo "pid:$!"; exit 3').then(
				() => undefined,
				(e: { code?: number; stdout?: string; leftRunning?: boolean }) => e,
			)
			pid = Number(/pid:(\d+)/u.exec(error?.stdout ?? '')?.[1])
			expect(error?.code).toBe(3)
			expect(error?.leftRunning).toBe(true)
		} finally {
			if (pid > 0 && alive(pid)) process.kill(pid, 'SIGKILL')
		}
	}, 40_000)

	it('does not claim anything when the program let go of the output', async () => {
		let pid = 0
		try {
			const result = await run('(sleep 25 >/dev/null 2>&1 & echo "pid:$!")')
			pid = Number(/pid:(\d+)/u.exec(result.stdout)?.[1])
			expect(result.leftRunning).toBeUndefined()
		} finally {
			if (pid > 0 && alive(pid)) process.kill(pid, 'SIGKILL')
		}
	}, 40_000)

	it('still returns all the output of an ordinary command', async () => {
		const result = await run('echo one; echo two >&2')
		expect(result.stdout).toBe('one\n')
		expect(result.stderr).toBe('two\n')
		expect(result.leftRunning).toBeUndefined()
	})
})
