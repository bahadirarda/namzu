import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, relative, resolve } from 'node:path'

function inside(root: string, path: string): boolean {
	const rel = relative(root, path)
	return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * The real path of a retained tool-output file the model may read, or
 * `undefined` when `candidate` is not one.
 *
 * Only this session's own retained directory counts. The file must be an
 * absolute path to a regular `.txt` file that is not a symbolic link, has no
 * other hard link, and whose real location is inside the directory's real
 * location (so a link anywhere along the path, or `..`, takes it out). Nothing
 * is created, and nothing but a read is offered.
 */
export async function resolveRetainedOutput(
	directory: string | undefined,
	candidate: string | undefined,
): Promise<string | undefined> {
	return resolveOwnFile(
		directory,
		candidate,
		(lexical) => extname(lexical).toLowerCase() === '.txt',
	)
}

/**
 * The real path of one of this session's own background job output files, or
 * `undefined` when `candidate` is not one.
 *
 * The same checks as {@link resolveRetainedOutput}, and a stricter name: the
 * file must sit directly in the session's job folder and be called exactly as
 * the registry names its files (`b` and eight characters, then `.log`). No
 * other file in that folder, and nothing beside it, becomes readable.
 */
export async function resolveJobOutput(
	directory: string | undefined,
	candidate: string | undefined,
): Promise<string | undefined> {
	return resolveOwnFile(directory, candidate, (lexical) => {
		if (!JOB_LOG_NAME.test(basename(lexical))) return false
		return directory !== undefined && resolve(dirname(lexical)) === resolve(directory)
	})
}

/** Whether `path` is named the way a job's output file is (`b` and eight characters, `.log`). */
export function isJobLogName(path: string): boolean {
	return JOB_LOG_NAME.test(basename(path))
}

const JOB_LOG_NAME = /^b[0-9a-z]{8}\.log$/

async function resolveOwnFile(
	directory: string | undefined,
	candidate: string | undefined,
	nameOk: (lexical: string) => boolean,
): Promise<string | undefined> {
	if (!directory || !candidate || !isAbsolute(candidate) || candidate.includes('\0'))
		return undefined
	try {
		const base = await realpath(directory)
		const lexical = resolve(candidate)
		if (!nameOk(lexical)) return undefined
		if (!inside(resolve(directory), lexical) && !inside(base, lexical)) return undefined
		const stat = await lstat(lexical)
		if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) return undefined
		const real = await realpath(lexical)
		if (!inside(base, real) || dirname(real) === real) return undefined
		return real
	} catch {
		return undefined
	}
}
