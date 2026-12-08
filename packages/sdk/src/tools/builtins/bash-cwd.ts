/**
 * The directory a `bash` call starts in, carried from one call to the next.
 *
 * A model that runs `cd packages/app` expects the next call to be there; shell
 * state (variables, functions, aliases) does not carry over, but the directory
 * does. After a foreground command the shell writes its physical directory to a
 * private file, and the next call of the same session starts there.
 *
 * Two limits keep this from widening what a command can reach. The new
 * directory has to lie inside the turn's roots (the working directory, the
 * directories added for the session, any path this call was approved for); a
 * command that leaves them is put back at the session's working directory and
 * the result says so. And a directory that no longer exists is dropped, and the next result says so. Nothing here applies to a sandboxed command or to a Windows shell
 * other than Git Bash, whose paths a host process cannot use as they are printed.
 * Git Bash is read back with `pwd -PW` (`C:/Users/me/work`), turned into a
 * Windows path, and refused when its spelling hides what it names (a short
 * name, a device form): the previous folder is kept then.
 */

import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { forgetAllShellSessions } from '../../authorization/shell-session-state.js'
import { tempFilePath } from '../../utils/temp.js'
import {
	MAX_SESSIONS,
	carried,
	clearCarried,
	effectiveBashWorkingDirectory,
	rememberLastShellDirectory,
	startingDirectory,
	takeGoneDirectory,
} from '../carried-directory.js'
import { checkoutOf } from '../checkout.js'
import { pathOutsideRoots, toolRoots } from '../paths.js'
import { isWithinWindows, usesWindowsPaths, windowsBashDirectory } from '../windows-path.js'
import { readBoundedFile } from './bounded-file-read.js'

/**
 * The notice appended to a result when the command left the allowed directories.
 * With the folder the command ended in, it says why, so the next call does not
 * `cd` there again and be put back again.
 */
export function cwdResetNotice(base: string, left?: string): string {
	if (left === undefined) return `Shell cwd was reset to ${base}`
	return `Shell cwd was reset to ${base}: ${left} is not one of the folders this session works in, so every call starts in ${base}. Ask the person to add that folder to work there. This note is for you: say it in plain words, not as a shell setting.`
}

/**
 * The notice appended to a result when the folder the last call ended in no longer
 * exists, so this call started in the base folder instead.
 */
export function cwdGoneNotice(base: string, gone: string, redirected = false): string {
	if (redirected) {
		return `Shell cwd was reset to ${base}: ${gone} now leads somewhere else, so every call starts in ${base}.`
	}
	return `Shell cwd was reset to ${base}: ${gone} no longer exists.`
}

/**
 * Said when the shell moved between two checkouts of one repository: into a
 * linked worktree, or back out of one. The model otherwise `cd`s back to the
 * folder it started in on the next call.
 */
async function checkoutMoveSentence(from: string, to: string): Promise<string | undefined> {
	const [was, now] = await Promise.all([checkoutOf(from), checkoutOf(to)])
	if (was === undefined || now === undefined) return undefined
	if (was.commonDir !== now.commonDir || was.toplevel === now.toplevel) return undefined
	if (now.commonDir !== join(now.toplevel, '.git')) {
		return `This is a linked worktree of the same repository, with its own files and branch: run commands from here and do not cd back to ${was.toplevel}.`
	}
	return 'This is the main checkout of the repository, left from a linked worktree.'
}

/** Single-quote `text` for a POSIX shell. */
function shellQuote(text: string): string {
	return `'${text.replace(/'/g, `'\\''`)}'`
}

/**
 * Runs `command` unchanged and records the directory it ended in. The exit
 * status is the command's own. A command that ends the shell itself (`exit`)
 * records nothing, so the directory stays as it was.
 */
export function withCwdCapture(
	command: string,
	file: string,
	options: { readonly windowsBash?: boolean } = {},
): string {
	// Git Bash prints the physical folder in its drive form with `-W`, and opens the file by the
	// forward-slash spelling of its Windows path.
	const pwd = options.windowsBash === true ? 'pwd -PW' : 'pwd -P'
	const target = options.windowsBash === true ? file.replace(/\\/g, '/') : file
	return `eval ${shellQuote(command)}\n__namzu_status=$?\n${pwd} >| ${shellQuote(target)} 2>/dev/null\nexit $__namzu_status`
}

export function newCwdFile(): string {
	return tempFilePath(`cwd-${randomUUID()}`)
}

/**
 * Reads what the finished command recorded and keeps it for the next call.
 * Returns the notice to append when the directory was outside the roots (put back) or moved inside them.
 */
export async function recordDirectory(
	sessionId: string,
	file: string,
	context: Parameters<typeof toolRoots>[0],
	/** Told once when the directory the next call starts in is a different folder from this call's. */
	onChange?: (change: {
		readonly from: string
		readonly to: string
	}) => Promise<void> | void,
	/** The shell is Git Bash on Windows: the file holds a `pwd -PW` folder. */
	options: { readonly windowsBash?: boolean } = {},
): Promise<string | undefined> {
	const previous = carried.get(sessionId)
	const from =
		previous !== undefined && previous.base === context.workingDirectory
			? previous.cwd
			: context.workingDirectory
	let reported: string
	try {
		reported = (await readBoundedFile(file, 64 * 1024)).toString('utf8').trim()
	} catch {
		return undefined
	} finally {
		await rm(file, { force: true })
	}
	if (reported === '') return undefined
	if (options.windowsBash === true) {
		const native = windowsBashDirectory(reported, undefined, toolRoots(context))
		// Not a drive path, or spelled so that it hides what it names: the previous folder stays.
		if (native === undefined) {
			return /^[A-Za-z]:[\\/]/u.test(reported)
				? `Shell cwd stayed ${from}: ${reported} is spelled so that it hides what it names (a short name, a device form or a data stream), so it is not carried. Use its full path.`
				: undefined
		}
		reported = native
	}
	rememberLastShellDirectory(sessionId, reported)
	const base = context.workingDirectory
	const outside = await pathOutsideRoots(toolRoots(context), reported)
	const next = outside === undefined ? reported : base
	carried.delete(sessionId)
	if (next !== base) {
		carried.set(sessionId, { base, cwd: next })
		if (carried.size > MAX_SESSIONS) {
			const oldest = carried.keys().next().value
			if (oldest !== undefined) carried.delete(oldest)
		}
	}
	const moved = !sameFolder(from, next)
	if (onChange !== undefined && moved) {
		try {
			await onChange({ from, to: next })
		} catch {
			// A host's observer must not fail the command that already ran.
		}
	}
	if (outside !== undefined) return cwdResetNotice(base, reported)
	// A move inside the roots is not announced: a call starts where the last one ended, as the
	// description says, and a note on every `cd` did not stop the model from repeating it. Only a
	// move between two checkouts of one repository is said, because that changes the files.
	if (moved) return checkoutMoveSentence(from, next).catch(() => undefined)
	return undefined
}

/**
 * The folder a call's `workdir` names: resolved against the session folder and an
 * existing directory. Inside the roots it just runs there; outside them the gate
 * has already read the call as the `cd <folder> &&` line it stands for, so a person
 * is asked the same question as for a cd.
 */
export async function resolveWorkdir(
	workdir: string,
	context: Parameters<typeof toolRoots>[0] & { readonly sandbox?: unknown },
	leavesSandbox = false,
): Promise<{ readonly dir: string } | { readonly error: string }> {
	// A sandbox is given no starting folder and its paths are not the host's: refuse rather than
	// check a host folder and then run the command somewhere else.
	if (context.sandbox !== undefined && !leavesSandbox) {
		return {
			error:
				"workdir is not available in a sandbox: its folders are not the host's. Use absolute paths, or a folder flag such as `git -C`. Nothing ran.",
		}
	}
	const dir = resolve(context.workingDirectory, workdir)
	let error: string | undefined
	try {
		if (!statSync(dir).isDirectory()) error = `workdir ${dir} is not a folder. Nothing ran.`
	} catch {
		error = `workdir ${dir} does not exist. Nothing ran.`
	}
	return error === undefined ? { dir } : { error }
}

/** Whether two paths are one folder: the shell reports its physical path, a session may hold a link. */
function sameFolder(a: string, b: string): boolean {
	if (a === b) return true
	if (usesWindowsPaths()) {
		// One Windows folder has several spellings (8.3 alias, case, slash kind).
		return isWithinWindows(a, b) && isWithinWindows(b, a)
	}
	try {
		return realpathSync(a) === realpathSync(b)
	} catch {
		return false
	}
}

export { effectiveBashWorkingDirectory, startingDirectory, takeGoneDirectory }

/** For tests: forget every session. */
export function forgetCarriedDirectories(): void {
	clearCarried()
	forgetAllShellSessions()
}

// Enumerable symbol crosses the executor's context copies, never the model's
// JSON input. No public ToolContext field or caller-authored cwd is trusted.
const REVIEWED_CWD = Symbol('namzu.bash.reviewed-cwd')

export function pinBashWorkingDirectory(context: object, cwd: string): void {
	Object.defineProperty(context, REVIEWED_CWD, {
		value: cwd,
		enumerable: true,
		configurable: true,
	})
}

export function bashWorkingDirectoryForExecution(context: {
	sessionId?: string
	workingDirectory: string
	sandbox?: unknown
}): string {
	const current = effectiveBashWorkingDirectory(context.sessionId, context.workingDirectory, {
		sandboxed: context.sandbox !== undefined,
	})
	const reviewed = (context as { [REVIEWED_CWD]?: string })[REVIEWED_CWD]
	if (reviewed !== undefined && current !== reviewed)
		throw new Error(
			'Shell working directory changed after this call was reviewed. Nothing ran. Retry the call so its paths can be checked in the current directory.',
		)
	return reviewed ?? current
}

// The folder a call's `workdir` led to when it was reviewed, as a physical path (`null`: it was
// not there). A link moved after the question is not followed to somewhere nobody was asked about.
const REVIEWED_WORKDIR = Symbol('namzu.bash.reviewed-workdir')

export function pinBashWorkdir(context: object, physical: string | null): void {
	Object.defineProperty(context, REVIEWED_WORKDIR, {
		value: physical,
		enumerable: true,
		configurable: true,
	})
}

/** The physical folder a call's `workdir` led to at review, `null` if absent then, undefined if not pinned. */
export function reviewedBashWorkdir(context: object): string | null | undefined {
	return (context as { [REVIEWED_WORKDIR]?: string | null })[REVIEWED_WORKDIR]
}

/** The physical path of the folder `workdir` names now, or null when it cannot be read. */
export function physicalWorkdir(base: string, workdir: string): string | null {
	try {
		return realpathSync(resolve(base, workdir))
	} catch {
		return null
	}
}

/** The folder the executor pinned for a call when it was reviewed, or undefined when none was. */
export function reviewedShellWorkingDirectory(context: object): string | undefined {
	return (context as { [REVIEWED_CWD]?: string })[REVIEWED_CWD]
}
