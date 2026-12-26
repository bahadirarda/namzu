/**
 * What a thread did in a Git worktree of its own: where the copy is, which branch it is on, and which
 * files differ from where it started. Read only: nothing here merges, commits or removes anything.
 */

import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { type GitRunBytes, runGitBytes } from '../../commands/desktop-host-header.js'
import { unchangedLocalFiles } from '../worktrees/copied-files.js'

/** One copy a thread was given, as its record keeps it. */
export interface ThreadCopy {
	readonly path: string
	readonly branch: string
	/** The commit the copy started from. */
	readonly base?: string
}

export interface ThreadCopyFile {
	readonly path: string
	readonly change: 'added' | 'changed' | 'deleted'
	/** Not in a commit yet, so a merge of the branch leaves it out. */
	readonly uncommitted?: true
}

export interface ThreadCopyReport {
	readonly branch: string
	readonly path: string
	/** The copy's folder is no longer there. */
	readonly folderGone?: true
	/** The branch is no longer there either. */
	readonly branchGone?: true
	readonly files: readonly ThreadCopyFile[]
	/** How many further files changed than are listed. */
	readonly more?: number
	/** Commits the branch has that it did not start with. */
	readonly commits?: number
	/** Those commits are already in the project folder's branch. */
	readonly merged?: true
	/** Git could not be read, so the list may be incomplete. */
	readonly unread?: true
}

/** A thread that started over keeps the copies before; the oldest are dropped past this many. */
export const THREAD_COPIES_KEPT = 8
const FILES_LISTED = 200
const LIMITS = { maxBytes: 512 * 1024, timeoutMs: 5_000 }

/** A copy read from a saved record, or undefined when it is not one. */
export function readThreadCopy(raw: unknown): ThreadCopy | undefined {
	if (typeof raw !== 'object' || raw === null) return undefined
	const row = raw as Record<string, unknown>
	const { path, branch, base } = row
	if (typeof path !== 'string' || path.length > 4_096 || !isAbsolute(path)) return undefined
	// A leading hyphen would read to git as an option.
	if (typeof branch !== 'string' || branch.length > 300 || !/^[^-\s][^\s]*$/u.test(branch))
		return undefined
	return {
		path,
		branch,
		...(typeof base === 'string' && /^[0-9a-f]{7,64}$/u.test(base) ? { base } : {}),
	}
}

const changeOf = (code: string): ThreadCopyFile['change'] =>
	code.includes('D') ? 'deleted' : code.includes('A') || code.includes('?') ? 'added' : 'changed'

/**
 * Read one copy. `folder` is the project's own folder, which still knows the branch once the copy's
 * folder is gone.
 */
export async function describeThreadCopy(
	copy: ThreadCopy,
	folder: string,
	run: GitRunBytes = runGitBytes,
): Promise<ThreadCopyReport> {
	const there = existsSync(copy.path)
	const at = there ? copy.path : folder
	let unread = false
	const git = async (cwd: string, args: readonly string[]): Promise<string | undefined> => {
		try {
			const out = await run(args, cwd, LIMITS)
			if (out.truncated) unread = true
			return out.data.toString('utf8')
		} catch {
			return undefined
		}
	}
	const tip = there ? 'HEAD' : `refs/heads/${copy.branch}`
	const branchThere =
		(await git(folder, ['rev-parse', '--verify', '--quiet', `refs/heads/${copy.branch}`])) !==
		undefined
	if (!there && !branchThere)
		return { branch: copy.branch, path: copy.path, folderGone: true, branchGone: true, files: [] }
	const base =
		copy.base ?? (await git(folder, ['merge-base', 'HEAD', `refs/heads/${copy.branch}`]))?.trim()
	const files = new Map<string, ThreadCopyFile>()
	let commits: number | undefined
	if (base) {
		const committed = await git(at, [
			'diff',
			'--name-status',
			'--no-renames',
			'-z',
			base,
			tip,
			'--',
		])
		if (committed === undefined) unread = true
		const parts = (committed ?? '').split('\0')
		for (let index = 0; index + 1 < parts.length; index += 2) {
			const path = parts[index + 1]
			if (path) files.set(path, { path, change: changeOf(parts[index] ?? '') })
		}
		const counted = (await git(at, ['rev-list', '--count', `${base}..${tip}`]))?.trim()
		if (counted && /^\d+$/u.test(counted)) commits = Number(counted)
	} else unread = true
	if (there) {
		const status = await git(copy.path, [
			'status',
			'--porcelain',
			'--no-renames',
			'--untracked-files=all',
			'-z',
		])
		if (status === undefined) unread = true
		// A local file the copy was only given is not something the thread did.
		const given = await unchangedLocalFiles(copy.path).catch(() => new Set<string>())
		for (const entry of (status ?? '').split('\0')) {
			const path = entry.slice(3)
			if (path && !(entry.startsWith('??') && given.has(path)))
				files.set(path, { path, change: changeOf(entry.slice(0, 2)), uncommitted: true })
		}
	}
	const merged =
		commits !== undefined &&
		commits > 0 &&
		branchThere &&
		(await git(folder, ['merge-base', '--is-ancestor', `refs/heads/${copy.branch}`, 'HEAD'])) !==
			undefined
	const listed = [...files.values()].sort((a, b) => a.path.localeCompare(b.path))
	return {
		branch: copy.branch,
		path: copy.path,
		...(there ? {} : { folderGone: true as const }),
		...(branchThere ? {} : { branchGone: true as const }),
		files: listed.slice(0, FILES_LISTED),
		...(listed.length > FILES_LISTED ? { more: listed.length - FILES_LISTED } : {}),
		...(commits !== undefined ? { commits } : {}),
		...(merged ? { merged: true as const } : {}),
		...(unread ? { unread: true as const } : {}),
	}
}
