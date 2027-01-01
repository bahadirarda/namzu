import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
	LOGIN_PATH_TIMEOUT_MS,
	loginPathDisabled,
	mergeLoginPath,
	readLoginPath,
	resetLoginPathForTesting,
	startLoginPathRead,
	withLoginPath,
} from './login-path.js'

const posix = process.platform !== 'win32'
const dirs: string[] = []

/** A shell that behaves like a login shell: prints noise, then runs the `-c` text with a longer PATH. */
function fakeShell(body: string): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-login-path-'))
	dirs.push(dir)
	const file = join(dir, 'fakeshell')
	writeFileSync(file, `#!/bin/sh\n${body}\n`)
	chmodSync(file, 0o755)
	return file
}

const LOGIN_SHELL = `echo "welcome banner"
export PATH="/opt/shims:/home/me/.nvm/bin:$PATH"
export BASH_ENV=/tmp/never
eval "$4"`

afterEach(() => {
	resetLoginPathForTesting()
	vi.useRealTimers()
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('mergeLoginPath', () => {
	it('keeps existing entries in order and appends the new ones', () => {
		expect(mergeLoginPath('/usr/bin:/bin', '/opt/a:/usr/bin:/opt/b:/bin')).toBe(
			'/usr/bin:/bin:/opt/a:/opt/b',
		)
	})

	it('adds nothing for empty entries, repeats or Windows drive mounts', () => {
		expect(mergeLoginPath('/usr/bin', '::/usr/bin:/mnt/c/Windows:/mnt/d')).toBe('/usr/bin')
	})
})

describe('the switch', () => {
	it('is on unless the variable names a real value', () => {
		expect(loginPathDisabled({})).toBe(false)
		expect(loginPathDisabled({ NAMZU_DISABLE_LOGIN_PATH: '0' })).toBe(false)
		expect(loginPathDisabled({ NAMZU_DISABLE_LOGIN_PATH: '1' })).toBe(true)
	})

	it('starts no shell when it is off or on Windows', async () => {
		const spawnImpl = vi.fn()
		const off = { NAMZU_DISABLE_LOGIN_PATH: '1', SHELL: '/bin/sh' }
		await expect(
			readLoginPath({ env: off, spawnImpl: spawnImpl as never }),
		).resolves.toBeUndefined()
		await expect(
			readLoginPath({ env: {}, platform: 'win32', spawnImpl: spawnImpl as never }),
		).resolves.toBeUndefined()
		expect(spawnImpl).not.toHaveBeenCalled()
	})
})

describe.skipIf(!posix)('readLoginPath', () => {
	it('reads only the PATH between the markers from the person shell', async () => {
		const shell = fakeShell(LOGIN_SHELL)
		const value = await readLoginPath({ env: { SHELL: shell, PATH: '/usr/bin:/bin' } })
		expect(value?.startsWith('/opt/shims:/home/me/.nvm/bin:')).toBe(true)
		expect(value).not.toContain('welcome banner')
	})

	it('tells the shell to leave out its own update check, and no command after it', async () => {
		// What a shell framework does at its start: it asks about its update unless it is told not to.
		const shell = fakeShell(`[ "$DISABLE_AUTO_UPDATE" = true ] || exit 1\n${LOGIN_SHELL}`)
		const env = { SHELL: shell, PATH: '/usr/bin', DISABLE_AUTO_UPDATE: 'false' }
		await startLoginPathRead({ env })
		const command = withLoginPath({ PATH: '/usr/bin', DISABLE_AUTO_UPDATE: 'false' })
		expect(command).toEqual({
			PATH: '/usr/bin:/opt/shims:/home/me/.nvm/bin',
			DISABLE_AUTO_UPDATE: 'false',
		})
	})

	it('gives nothing, with one debug line, when the shell prints no markers', async () => {
		const shell = fakeShell('echo nothing useful')
		const debug = vi.fn()
		await expect(readLoginPath({ env: { SHELL: shell }, debug })).resolves.toBeUndefined()
		expect(debug).toHaveBeenCalledTimes(1)
	})

	it('gives nothing when the shell cannot be started', async () => {
		const debug = vi.fn()
		await expect(
			readLoginPath({ env: { SHELL: '/nonexistent/namzu-shell' }, debug }),
		).resolves.toBeUndefined()
		expect(debug).toHaveBeenCalledTimes(1)
	})

	it('adds the login PATH to a command environment without importing anything else', async () => {
		const shell = fakeShell(LOGIN_SHELL)
		await startLoginPathRead({ env: { SHELL: shell, PATH: '/usr/bin' } })
		const input = { PATH: '/usr/bin:/bin', HOME: '/h' }
		const merged = withLoginPath(input)
		expect(merged.PATH?.startsWith('/usr/bin:/bin:/opt/shims:/home/me/.nvm/bin')).toBe(true)
		expect(merged.HOME).toBe('/h')
		expect(Object.keys(merged).sort()).toEqual(['HOME', 'PATH'])
		expect(merged).not.toHaveProperty('BASH_ENV')
		expect(input.PATH).toBe('/usr/bin:/bin')
	})
})

describe('a process that ends during the read', () => {
	/** How many listeners the ways a process ends have right now. */
	const listening = () =>
		(['exit', 'SIGINT', 'SIGTERM', 'SIGHUP'] as const).map((name) => process.listenerCount(name))

	function pendingRead() {
		const child = Object.assign(new EventEmitter(), {
			stdout: new PassThrough(),
			pid: undefined,
			kill: vi.fn(),
		})
		const pending = readLoginPath({
			env: { SHELL: '/bin/sh' },
			platform: 'linux',
			spawnImpl: vi.fn(() => child) as never,
		})
		return { child, pending }
	}

	it('is listened for only while the shell is asked', async () => {
		const before = listening()
		const { child, pending } = pendingRead()
		expect(listening()).toEqual(before.map((count) => count + 1))
		child.emit('close')
		await pending
		expect(listening()).toEqual(before)
	})

	it('takes no signal from an Electron main process, which quits through exit by itself', async () => {
		const host = process as { type?: string }
		const type = host.type
		host.type = 'browser'
		try {
			const before = listening()
			const { child, pending } = pendingRead()
			expect(listening()).toEqual(before.map((count, at) => (at === 0 ? count + 1 : count)))
			child.emit('close')
			await pending
			expect(listening()).toEqual(before)
		} finally {
			host.type = type
		}
	})
})

describe('the time limit', () => {
	it('drops a shell that does not answer, kills it and logs one line', async () => {
		vi.useFakeTimers()
		const child = Object.assign(new EventEmitter(), {
			stdout: new PassThrough(),
			pid: undefined,
			kill: vi.fn(),
		})
		const spawnImpl = vi.fn(() => child)
		const debug = vi.fn()
		const pending = readLoginPath({
			env: { SHELL: '/bin/sh' },
			platform: 'linux',
			spawnImpl: spawnImpl as never,
			debug,
		})
		await vi.advanceTimersByTimeAsync(LOGIN_PATH_TIMEOUT_MS)
		await expect(pending).resolves.toBeUndefined()
		expect(child.kill).toHaveBeenCalledWith('SIGKILL')
		expect(debug).toHaveBeenCalledTimes(1)
		const [file, args, options] = spawnImpl.mock.calls[0] as unknown as [
			string,
			string[],
			{ stdio: unknown[] },
		]
		expect(file).toBe('/bin/sh')
		expect(args.slice(0, 3)).toEqual(['-l', '-i', '-c'])
		expect(options.stdio[0]).toBe('ignore')
	})

	it('changes nothing while no answer has come', () => {
		const env = { PATH: '/usr/bin' }
		expect(withLoginPath(env)).toBe(env)
	})
})
