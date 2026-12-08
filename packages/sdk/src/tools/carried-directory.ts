/**
 * Where a session's shell is right now, kept apart from the shell tool so the
 * path helpers can read it without importing the tool.
 *
 * The shell tool carries its directory from one call to the next (see
 * `builtins/bash-cwd.ts`). The file tools have to agree with it: a relative
 * path means "here", and "here" is one folder for the shell and for `read`,
 * `edit` and `write` alike. This module holds the one value both read.
 */

import { realpathSync, statSync } from 'node:fs'

import { type CommandShell, hostCommandShell } from './command-shell.js'

export interface Carried {
	/** The working directory the session started with; the fallback. */
	readonly base: string
	cwd: string
}

/** Sessions remembered; the oldest is forgotten first. */
export const MAX_SESSIONS = 256
export const carried = new Map<string, Carried>()

/**
 * The last directory a shell command of the session ended in, even when it was
 * outside the roots and the shell was put back. The wrong-tree note compares an
 * edit's checkout with this one.
 */
const lastShell = new Map<string, string>()

export function rememberLastShellDirectory(sessionId: string, directory: string): void {
	lastShell.delete(sessionId)
	lastShell.set(sessionId, directory)
	if (lastShell.size > MAX_SESSIONS) {
		const oldest = lastShell.keys().next().value
		if (oldest !== undefined) lastShell.delete(oldest)
	}
}

export function lastShellDirectory(sessionId: string | undefined): string | undefined {
	return sessionId === undefined ? undefined : lastShell.get(sessionId)
}

/** Sessions whose carried folder was found removed, waiting for the next result to say so. */
const gone = new Map<string, { readonly directory: string; readonly redirected: boolean }>()

/** The folder that went away since the last call, once; the result of the call that starts at the base says so. */
export function takeGoneDirectory(
	sessionId: string,
): { readonly directory: string; readonly redirected: boolean } | undefined {
	const directory = gone.get(sessionId)
	gone.delete(sessionId)
	return directory
}

export function clearCarried(): void {
	carried.clear()
	lastShell.clear()
	gone.clear()
}

/** Where this session's next foreground call starts. Synchronous: the spawn must not wait on it. */
export function startingDirectory(sessionId: string, base: string): string {
	const entry = carried.get(sessionId)
	if (entry === undefined) return base
	if (entry.base !== base) {
		carried.delete(sessionId)
		return base
	}
	let redirected = false
	try {
		if (statSync(entry.cwd).isDirectory()) {
			// The shell reported a physical path. If the path now resolves elsewhere, a folder on it
			// was replaced by a link between calls: the roots were checked for the old place.
			if (realpathSync(entry.cwd) === entry.cwd) return entry.cwd
			redirected = true
		}
	} catch {
		// Removed or unreadable: start again from the base.
	}
	gone.delete(sessionId)
	gone.set(sessionId, { directory: entry.cwd, redirected })
	if (gone.size > MAX_SESSIONS) {
		const oldest = gone.keys().next().value
		if (oldest !== undefined) gone.delete(oldest)
	}
	entry.cwd = base
	return base
}

/**
 * The cwd used by bash execution and host authorization. Hosts must resolve it
 * for each call, not cache the session's initial directory. Sandboxed commands
 * (including sandbox escapes) and a Windows shell that is not Git Bash never use the carried cwd;
 * Git Bash reports it as a Windows path (`pwd -PW`) and carries it like a POSIX shell.
 */
export function effectiveBashWorkingDirectory(
	sessionId: string | undefined,
	workingDirectory: string,
	options: {
		sandboxed?: boolean
		shell?: Pick<CommandShell, 'path' | 'windows'> & Partial<Pick<CommandShell, 'dialect'>>
	} = {},
): string {
	const shell = options.shell ?? hostCommandShell()
	const unreadable = shell.windows === true && shell.dialect !== 'bash'
	if (options.sandboxed || sessionId === undefined || unreadable || shell.path === undefined)
		return workingDirectory
	return startingDirectory(sessionId, workingDirectory)
}

/**
 * The key a session's PowerShell folder is carried under: beside the `bash`
 * one, never the same, since the two shells end in different places.
 */
export function powershellCarryKey(sessionId: string): string {
	return `${sessionId}\u0000powershell`
}

/**
 * Where a session's next foreground PowerShell call starts. Unlike `bash`, this
 * works on Windows: the folder is a native path there. A sandboxed turn never
 * carries one.
 */
export function effectivePowerShellWorkingDirectory(
	sessionId: string | undefined,
	workingDirectory: string,
	options: { sandboxed?: boolean } = {},
): string {
	if (options.sandboxed || sessionId === undefined) return workingDirectory
	return startingDirectory(powershellCarryKey(sessionId), workingDirectory)
}
