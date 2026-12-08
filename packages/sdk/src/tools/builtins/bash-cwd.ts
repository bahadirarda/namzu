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
 * the result says so. And a directory that no longer exists is dropped without
 * ceremony. Nothing here applies to a sandboxed command or to Windows shells,
 * whose paths a host process cannot use as they are printed.
 */

import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { lexShellCommandLine } from '../../authorization/shell-lexer.js'
import { forgetAllShellSessions } from '../../authorization/shell-session-state.js'
import { tempFilePath } from '../../utils/temp.js'
import {
	MAX_SESSIONS,
	carried,
	clearCarried,
	effectiveBashWorkingDirectory,
	rememberLastShellDirectory,
	startingDirectory,
} from '../carried-directory.js'
import { checkoutOf } from '../checkout.js'
import { pathOutsideRoots, toolRoots } from '../paths.js'
import { isWithinWindows, usesWindowsPaths } from '../windows-path.js'
import { readBoundedFile } from './bounded-file-read.js'

/**
 * The notice appended to a result when the command left the allowed directories.
 * With the folder the command ended in, it says why, so the next call does not
 * `cd` there again and be put back again.
 */
export function cwdResetNotice(base: string, left?: string): string {
	if (left === undefined) return `Shell cwd was reset to ${base}`
	return `Shell cwd was reset to ${base}: ${left} is not one of the folders this session works in, so every call starts in ${base}. Ask the person to add that folder to work there.`
}

/**
 * The notice appended to a result when the command moved the shell inside the
 * allowed directories. Silent moves left the model holding two pictures of
 * "here"; this names the new one and what follows from it.
 */
export function cwdMovedNotice(from: string, to: string): string {
	return `Shell cwd is now ${to} (was ${from}). Relative paths in the shell and in the file tools resolve there until the next change.`
}

/**
 * One line for a call that began with `cd` into the folder the shell was
 * already in: the model does it on nearly every call, and a call starts where
 * the last one ended. Read with the shell lexer, so a quoted or substituted
 * target is not guessed at. Undefined for any other line.
 */
export function wastedCdNotice(command: string, start: string): string | undefined {
	const first = lexShellCommandLine(command).commands[0]
	if (first === undefined || first.origin !== 'line') return undefined
	const words = first.words.slice(first.assignments)
	const target = words[1]
	if (words.length !== 2 || words[0]?.value !== 'cd' || words[0].quoted || words[0].expands) {
		return undefined
	}
	if (target === undefined || target.expands || target.substitutes || target.value === '') {
		return undefined
	}
	if (target.value.startsWith('-') || target.value.startsWith('~')) return undefined
	if (!sameFolder(resolve(start, target.value), start)) return undefined
	return `The shell was already in ${start}: a call starts where the last cd left it, so leave out a cd to it.`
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
export function withCwdCapture(command: string, file: string): string {
	return `eval ${shellQuote(command)}\n__namzu_status=$?\npwd -P >| ${shellQuote(file)} 2>/dev/null\nexit $__namzu_status`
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
	/** The command line that ran, to say when its leading `cd` went nowhere. */
	command?: string,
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
	if (moved) {
		const checkout = await checkoutMoveSentence(from, next).catch(() => undefined)
		const notice = cwdMovedNotice(from, next)
		return checkout === undefined ? notice : `${notice} ${checkout}`
	}
	return command === undefined ? undefined : wastedCdNotice(command, from)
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

export { effectiveBashWorkingDirectory, startingDirectory }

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
