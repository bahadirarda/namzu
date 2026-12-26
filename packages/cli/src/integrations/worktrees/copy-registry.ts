/**
 * The conversation copies this process has verified, and where each came from.
 *
 * A conversation in a worktree of its own reads what is committed from that
 * copy. What belongs to the person and is not in the repository stays with the
 * project folder: trust, local settings with their "always allow" answers,
 * project memory, plugin and tool-server choices. Those lookups ask here which
 * folder to use. A folder that is in no registered copy is its own answer, so
 * nothing changes for any other session.
 */

import { realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export interface ConversationCopy {
	/** The top of the copy, verified as a worktree of the project's repository. */
	readonly copyRoot: string
	/** The top of the work tree the project folder is in. */
	readonly sourceRoot: string
	/** The repository's shared git folder, which the copy commits into. */
	readonly gitCommonDirectory: string
	/** The local settings and memory files the copy tracks: those are read from it. */
	readonly committedLocal: ReadonlySet<string>
}

/** The memory file, which a copy has of its own only when the repository tracks it. */
export const COPY_MEMORY_FILE = '.namzu/MEMORY.md'

const copies = new Map<string, ConversationCopy>()

function canonical(folder: string): string {
	try {
		return realpathSync(resolve(folder))
	} catch {
		return resolve(folder)
	}
}

export function registerConversationCopy(copy: ConversationCopy): void {
	const copyRoot = canonical(copy.copyRoot)
	copies.set(copyRoot, {
		copyRoot,
		sourceRoot: canonical(copy.sourceRoot),
		gitCommonDirectory: canonical(copy.gitCommonDirectory),
		committedLocal: copy.committedLocal,
	})
}

function lookup(folder: string): { copy: ConversationCopy; inside: string } | undefined {
	if (copies.size === 0) return undefined
	const target = canonical(folder)
	for (const copy of copies.values()) {
		const inside = relative(copy.copyRoot, target)
		if (inside === '') return { copy, inside }
		if (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
			return { copy, inside }
	}
	return undefined
}

/** The shared git folder of the repository, when `folder` is in a conversation copy. */
export function copyGitDirectoryOf(folder: string): string | undefined {
	return lookup(folder)?.copy.gitCommonDirectory
}

/** The folder of the project `folder` stands for: the same place outside the copy, or itself. */
export function projectFolderOf(folder: string): string {
	const found = lookup(folder)
	return found ? join(found.copy.sourceRoot, found.inside) : folder
}

/** Where the person's file `name` of `folder` is kept. */
export function personalFolderOf(folder: string, name: string): string {
	const found = lookup(folder)
	if (!found || found.copy.committedLocal.has(name)) return folder
	return join(found.copy.sourceRoot, found.inside)
}
