import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
	mergeLoginPath,
	readLoginPath,
	resetLoginPathForTesting,
	startLoginPathRead,
	withLoginPath,
} from './login-path.js'

const posix = process.platform !== 'win32'
const dirs: string[] = []

function scratch(): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-login-attack-'))
	dirs.push(dir)
	return dir
}

/** A shell that runs `rc` first, as a startup file would, then the `-c` text. */
function rcShell(rc: string): string {
	const file = join(scratch(), 'fakeshell')
	writeFileSync(file, `#!/bin/sh\n${rc}\neval "$4"\n`)
	chmodSync(file, 0o755)
	return file
}

function gone(pid: number): boolean {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
		return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) === 'Z'
	} catch {
		return true
	}
}

afterEach(() => {
	resetLoginPathForTesting()
	vi.useRealTimers()
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe.skipIf(!posix)('a startup file that misbehaves', () => {
	it('a background child holding the output open does not cost the answer or leave a process', async () => {
		const dir = scratch()
		const pidFile = join(dir, 'pid')
		const shell = rcShell(`sleep 20 &\necho $! > '${pidFile}'\nexport PATH="/opt/late:$PATH"`)
		const value = await readLoginPath({
			env: { SHELL: shell, PATH: '/usr/bin' },
			timeoutMs: 60_000,
		})
		expect(value).toContain('/opt/late')
		const pid = Number(readFileSync(pidFile, 'utf8').trim())
		// The kill is a signal; the process is reaped a moment later.
		await vi.waitFor(() => expect(gone(pid)).toBe(true))
	}, 15_000)

	it('a shell that never exits is killed at the limit and nothing is read', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		const dir = scratch()
		const pidFile = join(dir, 'pid')
		const shell = rcShell(`echo $$ > '${pidFile}'\nwhile :; do sleep 1; done`)
		const pending = readLoginPath({ env: { SHELL: shell }, timeoutMs: 1000 })
		await vi.waitFor(() => expect(existsSync(pidFile)).toBe(true))
		vi.advanceTimersByTime(1000)
		expect(await pending).toBeUndefined()
		const pid = Number(readFileSync(pidFile, 'utf8').trim())
		await vi.waitFor(() => expect(gone(pid)).toBe(true))
	}, 15_000)

	it('a file that reads its input gets none and goes on', async () => {
		const shell = rcShell('read line; cat >/dev/null\nexport PATH="/opt/after-read:$PATH"')
		const value = await readLoginPath({
			env: { SHELL: shell },
			timeoutMs: 60_000,
		})
		expect(value).toContain('/opt/after-read')
	}, 15_000)

	it('megabytes of banner before the answer do not lose it', async () => {
		const shell = rcShell(
			`head -c 3000000 /dev/zero | tr '\\0' 'x'\nexport PATH="/opt/after-banner:$PATH"`,
		)
		const value = await readLoginPath({
			env: { SHELL: shell },
			timeoutMs: 60_000,
		})
		expect(value).toContain('/opt/after-banner')
	}, 15_000)

	it('starts the shell away from the project folder', async () => {
		const seen: Array<string | undefined> = []
		const spy = ((file: string, args: string[], options: { cwd?: string }) => {
			seen.push(options.cwd)
			return spawn(file, args, options as never)
		}) as unknown as typeof spawn
		const shell = rcShell('export PATH="/opt/x:$PATH"')
		await readLoginPath({
			env: { SHELL: shell, HOME: '/tmp' },
			spawnImpl: spy,
		})
		expect(seen).toEqual(['/tmp'])
	})

	it('leaks nothing but PATH: no function, alias, BASH_ENV or other variable', async () => {
		const shell = rcShell(
			`export SECRET_FROM_RC=1\nexport BASH_ENV=/tmp/evil\nexport GIT_ASKPASS=/tmp/evil\nexport PATH="/opt/ok:$PATH"`,
		)
		const value = await readLoginPath({
			env: { SHELL: shell, PATH: '/usr/bin' },
		})
		resetLoginPathForTesting()
		const before = { PATH: '/usr/bin', KEEP: 'a' }
		await startLoginPathRead({ env: { SHELL: shell, PATH: '/usr/bin' } })
		const merged = withLoginPath(before)
		expect(Object.keys(merged).sort()).toEqual(['KEEP', 'PATH'])
		expect(value).not.toContain('evil')
	})
})

describe('what the login PATH may add', () => {
	it('never adds a folder named relative to where the command runs', () => {
		// A model can write `bin/jq` into the project; `jq` is judged read-only by name.
		expect(mergeLoginPath('/usr/bin', '.:bin:node_modules/.bin:~/tools:../x:/opt/ok')).toBe(
			'/usr/bin:/opt/ok',
		)
	})

	it('never adds an entry with a control character', () => {
		expect(mergeLoginPath('/usr/bin', '/opt/a\nb:/opt/c\u0000d:/opt/ok')).toBe('/usr/bin:/opt/ok')
	})

	it('drops an answer too large to be a PATH rather than overflow every command', () => {
		const entries = Array.from({ length: 40_000 }, (_, i) => `/opt/e${i}`).join(':')
		expect(mergeLoginPath('/usr/bin', entries)).toBe('/usr/bin')
	})
})
