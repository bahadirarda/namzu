import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { delimiter, isAbsolute } from 'node:path'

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
 * them, and only absolute folders; a relative one is the project's to write into. Windows, a failed read and a read that outlasts its limit change
 * nothing. `NAMZU_DISABLE_LOGIN_PATH` turns the whole thing off. A process that
 * ends while the shell is still asked takes the shell's process group with it.
 */

export const DISABLE_LOGIN_PATH_ENV = 'NAMZU_DISABLE_LOGIN_PATH'

/** How long the login shell may take before its answer is dropped. */
export const LOGIN_PATH_TIMEOUT_MS = 3000

/** The longest PATH taken: one past it is not a PATH, and would overflow every command's environment. */
export const MAX_LOGIN_PATH_CHARS = 32_768

/** The signals a process ends by unless something in it answers them; such an end runs no `exit` listener. */
const ENDING_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/**
 * Run `stop` if this process ends before the returned function is called. It
 * covers `process.exit`, an uncaught error and the three ending signals, not a
 * SIGKILL, which no listener sees.
 */
function stopWithProcess(stop: () => void): () => void {
	// An Electron main process turns these signals into a quit of its own, which
	// emits `exit`; a listener here would take them from it for good.
	const signals = (process as { type?: string }).type === 'browser' ? [] : ENDING_SIGNALS
	const onSignal = (signal: NodeJS.Signals): void => {
		stop()
		remove()
		// With no other listener the signal ends the process as it would have.
		if (process.listenerCount(signal) === 0) process.kill(process.pid, signal)
	}
	const remove = (): void => {
		process.removeListener('exit', stop)
		for (const signal of signals) process.removeListener(signal, onSignal)
	}
	process.prependListener('exit', stop)
	// First in line, and gone before the next one runs: a listener that sends the
	// signal again only when it is alone counts right.
	for (const signal of signals) process.prependListener(signal, onSignal)
	return remove
}

function startDirectory(env: NodeJS.ProcessEnv): string {
	const home = env.HOME
	return home !== undefined && isAbsolute(home) ? home : homedir()
}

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
		let began = false
		let release = (): void => {}
		// Whatever the shell's startup files left running goes with the shell.
		const killShell = (): void => {
			try {
				if (child?.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
				else child?.kill('SIGKILL')
			} catch {
				// already gone
			}
		}
		const timer = setTimeout(() => finish(undefined, `no answer in ${timeoutMs} ms`), timeoutMs)
		timer.unref?.()
		const finish = (value: string | undefined, why?: string): void => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			release()
			// Whatever the answer, nothing the startup files left running outlives the
			// read (a `sleep &` that holds the output open, a watcher they started).
			killShell()
			if (value === undefined) debug(`login PATH not read: ${why ?? 'unknown'}`)
			resolve(value)
		}
		// Before the shell runs: a signal that came between the two would leave it behind.
		release = stopWithProcess(killShell)
		try {
			child = spawnFn(shell, ['-l', '-i', '-c', script], {
				stdio: ['ignore', 'pipe', 'ignore'],
				detached: true,
				// Not the project's folder: a startup hook that acts on the folder it is
				// started in (an env loader, a version switcher) must not read a project it
				// has not been told to trust.
				cwd: startDirectory(env),
				// A shell framework's check for its own update asks a question or the
				// network first, and nobody is there to answer.
				env: { ...env, DISABLE_AUTO_UPDATE: 'true' },
				windowsHide: true,
			})
		} catch (error) {
			finish(undefined, error instanceof Error ? error.message : 'spawn failed')
			return
		}
		child.on('error', (error) => finish(undefined, error.message))
		child.stdout?.setEncoding('utf8')
		// Banner text before the answer can be any size: only the tail that could
		// still be the start of the begin marker is kept until the marker is seen,
		// and the answer is taken the moment its end marker arrives, not when the
		// shell (or a process it left holding the output) lets go of the pipe.
		child.stdout?.on('data', (chunk: string) => {
			if (settled) return
			out += chunk
			if (!began) {
				const at = out.indexOf(begin)
				if (at < 0) {
					out = out.slice(-(begin.length - 1))
					return
				}
				began = true
				out = out.slice(at + begin.length)
			}
			const to = out.indexOf(end)
			if (to >= 0) {
				const value = out.slice(0, to)
				return finish(value === '' ? undefined : value, 'empty answer')
			}
			if (out.length > MAX_LOGIN_PATH_CHARS + end.length) finish(undefined, 'answer too large')
		})
		child.on('close', () => finish(undefined, 'no answer between the markers'))
	})
}

const WINDOWS_MOUNT = /^\/mnt\/[a-z](?:\/|$)/i

/**
 * `current` with the entries of `login` it lacks added after it. Existing
 * entries keep their order; empty entries and the Windows drive mounts of a
 * WSL machine are not added.
 */
export function mergeLoginPath(current: string, login: string): string {
	if (login.length > MAX_LOGIN_PATH_CHARS) return current
	const have = new Set(current.split(delimiter))
	const extra: string[] = []
	for (const entry of login.split(delimiter)) {
		if (entry === '' || have.has(entry) || WINDOWS_MOUNT.test(entry)) continue
		// A folder named relative to where a command runs would be the project's,
		// which a model can write into: `jq` is judged read-only by its name, and
		// `bin/jq` would answer to it. Control characters are not part of a folder.
		// biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point
		if (!isAbsolute(entry) || /[\u0000-\u001f\u007f]/.test(entry)) continue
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
