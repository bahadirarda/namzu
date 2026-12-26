/**
 * What a sandbox rooted in a linked git worktree may write outside its own
 * folder, so `git add` and `git commit` work there.
 *
 * A linked worktree keeps its index, its HEAD, the objects and the refs in the
 * repository's shared git folder, which is outside the worktree. That folder is
 * made writable, and everything in it that decides what git runs or where git
 * looks is kept read-only: the configuration, the hooks, the submodules' own git
 * folders, the main checkout's HEAD and index, and the files that tie each
 * worktree to the repository.
 */

import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

export interface LinkedWorktreeGitAccess {
	/** The shared git folder, writable. */
	readonly writable: string
	/**
	 * For a sandbox that can only mount folders, not deny paths: the folders in
	 * the shared one that a commit writes. A mount cannot keep a file from being
	 * created, so there the rest of the shared folder is mounted read-only.
	 */
	readonly mounted: readonly string[]
	/** Paths inside it, and the worktree's `.git` file, that stay read-only. A folder covers its content. */
	readonly readOnly: readonly string[]
	/** Folders whose own name may not change, though their content may. */
	readonly pinned: readonly string[]
}

/** The files of a git folder that say what git runs or where it looks. */
const ADMIN_FILES = ['commondir', 'gitdir', 'config.worktree'] as const

function real(path: string): string | undefined {
	try {
		return realpathSync(path)
	} catch {
		return undefined
	}
}

/**
 * The linked worktree of `commonDirectory` that `directory` is in, or
 * `undefined`. Proven from the repository's side: the worktree's git folder has
 * to sit in `<commonDirectory>/worktrees` and name the worktree's `.git` file
 * back, so a `.git` file written by hand points nowhere new.
 */
function worktreeOf(
	directory: string,
	commonDirectory: string,
): { readonly top: string; readonly admin: string } | undefined {
	for (let at = directory; ; at = dirname(at)) {
		const link = join(at, '.git')
		let entry: ReturnType<typeof lstatSync> | undefined
		try {
			entry = lstatSync(link)
		} catch {
			entry = undefined
		}
		if (entry !== undefined) {
			if (!entry.isFile()) return undefined
			try {
				const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(link, 'utf8'))?.[1]?.trim()
				if (!named) return undefined
				const admin = real(resolve(at, named))
				if (admin === undefined || dirname(admin) !== join(commonDirectory, 'worktrees'))
					return undefined
				const back = readFileSync(join(admin, 'gitdir'), 'utf8').trim()
				return real(resolve(admin, back)) === real(link) ? { top: at, admin } : undefined
			} catch {
				return undefined
			}
		}
		if (dirname(at) === at) return undefined
	}
}

/** What the sandbox rooted at `rootDir` may write in `gitCommonDirectory`, or `undefined`. */
export function linkedWorktreeGitAccess(
	rootDir: string,
	gitCommonDirectory: string,
): LinkedWorktreeGitAccess | undefined {
	const common = real(gitCommonDirectory)
	const root = real(rootDir)
	if (common === undefined || root === undefined) return undefined
	// The shared folder inside the root is already writable, and is not a linked worktree's case.
	if (common === root || common.startsWith(root + sep)) return undefined
	const worktree = worktreeOf(root, common)
	if (worktree === undefined) return undefined
	const worktrees = join(common, 'worktrees')
	let others: string[] = []
	try {
		others = readdirSync(worktrees)
	} catch {
		others = []
	}
	return {
		writable: common,
		mounted: [...['objects', 'refs', 'logs'].map((name) => join(common, name)), worktree.admin],
		readOnly: [
			...['config', 'config.worktree', 'commondir', 'HEAD', 'index', 'hooks', 'modules'].map(
				(name) => join(common, name),
			),
			...others.flatMap((name) => ADMIN_FILES.map((file) => join(worktrees, name, file))),
			join(worktree.top, '.git'),
		],
		pinned: [worktrees, ...others.map((name) => join(worktrees, name))],
	}
}
