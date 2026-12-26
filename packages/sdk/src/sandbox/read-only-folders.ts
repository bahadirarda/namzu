/**
 * The folders a program in a confining sandbox may read and not write, although
 * the folder around them is writable.
 *
 * A repository's `.git` holds hooks and configuration that decide what runs at
 * the next git command, outside the sandbox. `.agents` and `.namzu` hold what a
 * later session reads as instructions, hooks and permissions. An `.aws` profile
 * can name a program that fetches credentials. A sandboxed command that wrote
 * any of them would be running code, or granting itself rights, after the
 * sandbox is gone.
 */

import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

export const SANDBOX_READ_ONLY_FOLDER_NAMES = ['.git', '.agents', '.namzu', '.aws'] as const

function real(path: string): string | undefined {
	try {
		return realpathSync(path)
	} catch {
		return undefined
	}
}

/** `path` is `root` or something below it. */
export function isWithinPath(path: string, root: string): boolean {
	return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/**
 * The git folders a `.git` FILE stands for: the folder it names, and the shared
 * one that folder names (a linked worktree keeps its hooks and configuration
 * there). Empty for anything that does not point at a git folder.
 */
function pointedGitFolders(dotGit: string): string[] {
	try {
		if (!statSync(dotGit).isFile()) return []
		const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim()
		if (!named) return []
		const gitDirectory = real(resolve(dirname(dotGit), named))
		// Only a git folder: a file that names any other place makes nothing read-only.
		if (gitDirectory === undefined || !statSync(join(gitDirectory, 'HEAD')).isFile()) return []
		let shared: string | undefined
		try {
			const common = readFileSync(join(gitDirectory, 'commondir'), 'utf8').trim()
			shared = common ? real(resolve(gitDirectory, common)) : undefined
		} catch {
			shared = undefined
		}
		return shared === undefined ? [gitDirectory] : [gitDirectory, shared]
	} catch {
		return []
	}
}

/**
 * The read-only paths under the writable folders `roots` (canonical, absolute).
 *
 * A name that does not exist yet is listed too, so a backend that can refuse its
 * creation does. A path that is itself one of the writable folders is left out:
 * the host named it, and that is how it keeps a folder writable.
 */
export function sandboxReadOnlyPaths(roots: readonly string[]): string[] {
	const found = new Set<string>()
	for (const root of roots) {
		for (const name of SANDBOX_READ_ONLY_FOLDER_NAMES) {
			const path = join(root, name)
			found.add(path)
			let isLink = false
			try {
				isLink = lstatSync(path).isSymbolicLink()
			} catch {
				continue
			}
			const elsewhere = [
				...(isLink ? [real(path)] : []),
				...(name === '.git' ? pointedGitFolders(path) : []),
			]
			for (const target of elsewhere) {
				// One that holds a writable folder would take the whole folder with it.
				if (target !== undefined && !roots.some((kept) => isWithinPath(kept, target))) {
					found.add(target)
				}
			}
		}
	}
	for (const root of roots) found.delete(root)
	return [...found]
}

/** Every folder above `path`, nearest last. */
export function ancestorsOf(path: string): string[] {
	const above: string[] = []
	for (let at = dirname(path); at !== dirname(at); at = dirname(at)) above.unshift(at)
	return above
}
