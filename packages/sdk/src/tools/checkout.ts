/**
 * Which git checkout a path lives in, read from the files git keeps and
 * without starting a process.
 *
 * A repository can have several working trees: the main checkout and any
 * number of linked worktrees, each with its own files and HEAD. A session that
 * runs its tests in one and edits a file in another has made a mistake nobody
 * sees until the diff is read. This module names the two trees so the edit
 * tools can say so.
 */

import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export interface Checkout {
	/** The top folder of the working tree. */
	readonly toplevel: string
	/** The repository's shared git directory: equal for every worktree of one repository. */
	readonly commonDir: string
}

/** The checkout `path` (a file or folder, existing or not) lives in, or undefined outside any repository. */
export async function checkoutOf(path: string): Promise<Checkout | undefined> {
	let directory = resolve(path)
	for (let depth = 0; depth < 64; depth += 1) {
		const marker = join(directory, '.git')
		const info = await stat(marker).catch(() => undefined)
		if (info?.isDirectory()) return { toplevel: directory, commonDir: marker }
		if (info?.isFile()) {
			const gitDir = await linkedGitDir(marker, directory)
			if (gitDir === undefined) return undefined
			return { toplevel: directory, commonDir: await commonDirOf(gitDir) }
		}
		const parent = dirname(directory)
		if (parent === directory) return undefined
		directory = parent
	}
	return undefined
}

/** The `gitdir:` a linked worktree's `.git` file points at. */
async function linkedGitDir(file: string, base: string): Promise<string | undefined> {
	const text = await readFile(file, 'utf8').catch(() => '')
	const line = /^gitdir:\s*(.+?)\s*$/m.exec(text)
	if (line?.[1] === undefined) return undefined
	return isAbsolute(line[1]) ? line[1] : resolve(base, line[1])
}

/** A worktree's git directory names the shared one in its `commondir` file. */
async function commonDirOf(gitDir: string): Promise<string> {
	const text = await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => '')
	const named = text.trim()
	if (named === '') return gitDir
	return resolve(gitDir, named)
}

/**
 * One sentence when `target` is in a different checkout of the same
 * repository than the folder the shell last ran in, otherwise undefined.
 * Information, never a block: working across trees is sometimes the point.
 */
export async function wrongTreeNote(
	action: 'edit' | 'write',
	target: string,
	shellDirectory: string | undefined,
): Promise<string | undefined> {
	if (shellDirectory === undefined) return undefined
	const [shell, file] = await Promise.all([checkoutOf(shellDirectory), checkoutOf(dirname(target))])
	if (shell === undefined || file === undefined) return undefined
	if (shell.toplevel === file.toplevel || shell.commonDir !== file.commonDir) return undefined
	return `Note: this ${action} changed ${target} in ${file.toplevel}, but your shell commands last ran in ${shell.toplevel}, another checkout of the same repository. If you meant ${shell.toplevel}, undo it here and apply it there.`
}
