import { existsSync, readFileSync } from 'node:fs'
import { delimiter } from 'node:path'
import { loginPathDisabled, mergeLoginPath, readLoginPath } from '@namzu/sdk'
import { atomicWriteLater } from './write-queue.js'

/** How long the first engine waits for the login shell when no earlier answer is at hand. */
const WAIT_MS = 3_000
/** A slower shell is still listened to: its answer serves the next engine and the next start. */
const ASK_MS = 30_000

/** Where Apple's git is once its developer tools are on the Mac. */
const APPLE_GIT = [
	'/Library/Developer/CommandLineTools/usr/bin/git',
	'/Applications/Xcode.app/Contents/Developer/usr/bin/git',
]

/**
 * On a Mac without those tools `/usr/bin/git` only opens the box that installs them, so the app's
 * own `git` stands in front of it: it answers as a missing program does, and starts Apple's once it
 * is there. A git found earlier on PATH still wins.
 */
function guarded(path: string, guard: string, exists: (path: string) => boolean): string {
	const folders = path.split(delimiter).filter((folder) => folder !== guard)
	const at = folders.indexOf('/usr/bin')
	if (at >= 0 && !APPLE_GIT.some(exists)) folders.splice(at, 0, guard)
	return folders.join(delimiter)
}

/** The whole folders of a login shell's PATH, without the app's own; empty when it names none. */
function folders(login: string | undefined, guard: string): string {
	return mergeLoginPath('', login ?? '')
		.split(delimiter)
		.filter((folder) => folder !== guard)
		.join(delimiter)
}

function readKept(file: string): string | undefined {
	try {
		return readFileSync(file, 'utf8')
	} catch {
		return undefined
	}
}

export interface MacPath {
	/** Settles when an engine may start: at once with a kept answer, else with the shell's or when its time is over. */
	ready: Promise<void>
	/** Settles when the shell's answer of this start was taken in and kept. */
	settled: Promise<void>
}

/**
 * Finder starts an app with the system's folders alone on PATH, so a Node from Homebrew or a version
 * manager looks missing. Puts the folders of the person's login shell first in `env.PATH`, as they are
 * in a terminal. A shell can take seconds, so its last answer is kept in `file` and used at once at the
 * next start, while the shell is asked again: a changed answer reaches every engine started after it.
 * Without any answer the PATH stays, and a kept one is never replaced by nothing.
 */
export function adoptMacPath(options: {
	env: NodeJS.ProcessEnv
	/** The folder of the app's own `git` (`ToolchainLayout.gitGuard`). */
	gitGuard: string
	/** Holds the PATH of the login shell and nothing else. */
	file: string
	readLogin?: (env: NodeJS.ProcessEnv) => Promise<string | undefined>
	exists?: (path: string) => boolean
}): MacPath {
	const { env, gitGuard, file } = options
	const exists = options.exists ?? existsSync
	const given = env.PATH ?? ''
	const use = (login: string) => {
		env.PATH = guarded(login ? mergeLoginPath(login, given) : given, gitGuard, exists)
	}
	const kept = loginPathDisabled(env) ? '' : folders(readKept(file), gitGuard)
	use(kept)
	const ask = options.readLogin ?? ((shell) => readLoginPath({ env: shell, timeoutMs: ASK_MS }))
	// Asked with the PATH the app was given: a kept folder that is gone would come back in the answer.
	const answered = ask({ ...env, PATH: given }).then(
		(answer) => {
			const login = folders(answer, gitGuard)
			if (!login || login === kept) return undefined
			use(login)
			return login
		},
		() => undefined,
	)
	const settled = answered.then(async (login) => {
		// One that cannot be kept is asked for again at the next start.
		if (login) await atomicWriteLater(file, login, () => true).catch(() => undefined)
	})
	if (kept) return { ready: Promise.resolve(), settled }
	const ready = new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, WAIT_MS)
		void answered.then(() => {
			clearTimeout(timer)
			resolve()
		})
	})
	return { ready, settled }
}
