import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { isAbsoluteOutputPath, tidyOutputPath } from '../shared/output-path.js'
import { FILE_NOT_FOUND } from '../shared/plain-error.js'
import type { ProjectFileContent } from '../shared/protocol.js'
import { ProjectPathError } from './project-files.js'
import { type OutputAccess, readOutput, resolveOutput } from './session-output.js'

/**
 * Reads the file the Files pane names. The pane sends a project-relative path, but a file a turn
 * made arrives as the engine wrote it down: absolute, with either separator, a `\\?\` prefix, a
 * lower-case drive letter or (an engine in WSL) `/mnt/c/...`. An absolute path is resolved on disk
 * and read as a project file when it lands inside the folder; otherwise it is read only when a
 * conversation of the project made or handed it over. Anything else is refused.
 */

const platform = () => (process.platform === 'win32' ? 'win32' : 'posix')

export interface ProjectOutputReader {
	read(root: string, path: unknown): Promise<ProjectFileContent>
}

function insideRoot(root: string, real: string): string | undefined {
	const path = relative(root, real)
	if (path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path))
		return undefined
	return path.split(sep).join('/')
}

/** Both as they are on disk. A file that is there but may not be reached is not called gone. */
async function onDisk(root: string, native: string): Promise<{ realRoot: string; real: string }> {
	try {
		return { realRoot: await realpath(root), real: await realpath(native) }
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code
		throw new ProjectPathError(
			code === 'ENOENT' || code === 'ENOTDIR' ? FILE_NOT_FOUND : 'That path is not available.',
		)
	}
}

export async function readProjectOrOutput(
	root: string,
	path: unknown,
	reader: ProjectOutputReader,
	accesses: () => OutputAccess[],
): Promise<ProjectFileContent> {
	if (typeof path !== 'string' || path.length > 1_024) return reader.read(root, path)
	const tidy = tidyOutputPath(path, platform())
	if (!isAbsoluteOutputPath(tidy)) return reader.read(root, tidy === '' ? path : tidy)
	// A drive-letter path names nothing on a machine without drives; never let it resolve against the cwd.
	if (platform() === 'posix' && !tidy.startsWith('/'))
		throw new ProjectPathError('That path is not inside this project.')
	const native = process.platform === 'win32' ? tidy.replace(/\//g, '\\') : tidy
	const { realRoot, real } = await onDisk(root, native)
	const rel = insideRoot(realRoot, real)
	if (rel !== undefined) return reader.read(realRoot, rel)
	for (const access of accesses()) {
		try {
			return await readOutput(access, native, reader as never)
		} catch (error) {
			if (!(error instanceof ProjectPathError)) throw error
		}
	}
	throw new ProjectPathError('That path is not inside this project.')
}

/**
 * The real file a document read names when it is a file a conversation of the project handed over
 * or made outside the folder, or `undefined` when the path is one the project's own reader decides
 * (relative, or inside the folder). A path no conversation of the project made is refused.
 */
export async function outputDocumentPath(
	root: string,
	path: unknown,
	accesses: () => OutputAccess[],
): Promise<string | undefined> {
	if (typeof path !== 'string' || path.length > 1_024) return undefined
	const tidy = tidyOutputPath(path, platform())
	if (!isAbsoluteOutputPath(tidy)) return undefined
	if (platform() === 'posix' && !tidy.startsWith('/'))
		throw new ProjectPathError('That path is not inside this project.')
	const native = process.platform === 'win32' ? tidy.replace(/\//g, '\\') : tidy
	const { realRoot, real } = await onDisk(root, native)
	if (insideRoot(realRoot, real) !== undefined) return undefined
	for (const access of accesses()) {
		try {
			return (await resolveOutput(access, native)).absolute
		} catch (error) {
			if (!(error instanceof ProjectPathError)) throw error
		}
	}
	throw new ProjectPathError('That path is not inside this project.')
}
