import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { delimiter } from 'node:path'

/**
 * The PATH a person's login shell builds.
 *
 * When Namzu starts from a launcher or a desktop app it gets the short PATH
 * that program had, not the one a terminal has after the person's shell
 * startup files ran (version managers such as nvm, pyenv and asdf, Homebrew's
 * folders). So a command a model runs cannot find the tools the person uses
 * every day.
 *
 * The login shell is asked once per process, in the background, for nothing
 * but its PATH. Only that one value is taken: the shell's startup files are
 * never sourced into the command's shell, and no function or `BASH_ENV` comes
 * with it. Entries the command already has keep their order; new ones go after
 * them. Windows, a failed read and a read that outlasts its limit change
 * nothing. `NAMZU_DISABLE_LOGIN_PATH` turns the whole thing off.
 */

export const DISABLE_LOGIN_PATH_ENV = 'NAMZU_DISABLE_LOGIN_PATH'

/** How long the login shell may take before its answer is dropped. */
export const LOGIN_PATH_TIMEOUT_MS = 3000

export function loginPathDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
	const value = env[DISABLE_LOGIN_PATH_ENV]?.trim().toLowerCase()
	return value !== undefined && value !== '' && value !== '0' && value !== 'false'
}

export interface LoginPathReadOptions {
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	readonly timeoutMs?: number
	/** For tests: the spawn that starts the shell. */
	readonly spawnImpl?: typeof nodeSpawn
	/** One line when the read gave nothing. */
	readonly debug?: (message: string) => void
}

/**
 * Ask the person's login shell for its PATH. Resolves to the value, or
 * undefined (silently, with one debug line) when it cannot be had.
 */
export function readLoginPath(options: LoginPathReadOptions = {}): Promise<string | undefined> {
	const env = options.env ?? process.env
	const platform = options.platform ?? process.platform
	const debug = options.debug ?? (() => {})
	if (platform === 'win32' || loginPathDisabled(env)) return Promise.resolve(undefined)
	const shell = env.SHELL && env.SHELL.trim() !== '' ? env.SHELL : '/bin/bash'
	const nonce = randomBytes(8).toString('hex')
	const begin = `__NAMZU_PATH_BEGIN_${nonce}__`
	const end = `__NAMZU_PATH_END_${nonce}__`
	// The shell's startup files may print anything; only what sits between the
	// markers is read.
	const script = `printf '%s' '${begin}'; printf '%s' "$PATH"; printf '%s' '${end}'`
	const spawnFn = options.spawnImpl ?? nodeSpawn
	const timeoutMs = options.timeoutMs ?? LOGIN_PATH_TIMEOUT_MS

	return new Promise((resolve) => {
		let settled = false
		let child: ChildProcess | undefined
		let out = ''
		const timer = setTimeout(() => finish(undefined, `no answer in ${timeoutMs} ms`), timeoutMs)
		timer.unref?.()
		const finish = (value: string | undefined, why?: string): void => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			if (value === undefined) {
				try {
					if (child?.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
					else child?.kill('SIGKILL')
				} catch {
					// already gone
				}
				debug(`login PATH not read: ${why ?? 'unknown'}`)
			}
			resolve(value)
		}
		try {
			child = spawnFn(shell, ['-l', '-i', '-c', script], {
				stdio: ['ignore', 'pipe', 'ignore'],
				detached: true,
				env: { ...env },
				windowsHide: true,
			})
		} catch (error) {
			finish(undefined, error instanceof Error ? error.message : 'spawn failed')
			return
		}
		child.on('error', (error) => finish(undefined, error.message))
		child.stdout?.setEncoding('utf8')
		child.stdout?.on('data', (chunk: string) => {
			if (out.length < 1_000_000) out += chunk
		})
		child.on('close', () => {
			const from = out.indexOf(begin)
			const to = out.indexOf(end, from + begin.length)
			if (from < 0 || to < 0) return finish(undefined, 'no answer between the markers')
			const value = out.slice(from + begin.length, to)
			finish(value === '' ? undefined : value, 'empty answer')
		})
	})
}

const WINDOWS_MOUNT = /^\/mnt\/[a-z](?:\/|$)/i

/**
 * `current` with the entries of `login` it lacks added after it. Existing
 * entries keep their order; empty entries and the Windows drive mounts of a
 * WSL machine are not added.
 */
export function mergeLoginPath(current: string, login: string): string {
	const have = new Set(current.split(delimiter))
	const extra: string[] = []
	for (const entry of login.split(delimiter)) {
		if (entry === '' || have.has(entry) || WINDOWS_MOUNT.test(entry)) continue
		have.add(entry)
		extra.push(entry)
	}
	if (extra.length === 0) return current
	return current === '' ? extra.join(delimiter) : [current, ...extra].join(delimiter)
}

let started: Promise<void> | undefined
let loginPath: string | undefined

/**
 * Start the once-per-process read without waiting for it. Later calls do
 * nothing; the answer is used by {@link withLoginPath} as soon as it is there.
 * Returns the pending read so a caller that wants to can await it.
 */
export function startLoginPathRead(options: LoginPathReadOptions = {}): Promise<void> {
	if (started === undefined) {
		started = readLoginPath(options).then((value) => {
			loginPath = value
		})
	}
	return started
}

/** `env` with the login PATH merged in, once it has been read; otherwise unchanged. */
export function withLoginPath(env: Record<string, string>): Record<string, string> {
	if (loginPath === undefined || process.platform === 'win32') return env
	const key = Object.keys(env).find((k) => k === 'PATH')
	const current = key === undefined ? '' : (env[key] ?? '')
	const merged = mergeLoginPath(current, loginPath)
	if (merged === current) return env
	return { ...env, PATH: merged }
}

/** For tests: forget the process-wide answer. */
export function resetLoginPathForTesting(): void {
	started = undefined
	loginPath = undefined
}
