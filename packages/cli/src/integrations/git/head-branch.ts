/**
 * The branch checked out around a folder, read from git's own `HEAD` file, for the places that ask
 * again and again and want only the name: the line under the message box, the session panel and
 * the terminal footer. A `git` process for that is dear on Windows, where each one is scanned.
 *
 * It answers only what the files say plainly. Anything else (a detached `HEAD`, a reftable
 * repository, a folder that looks like a bare repository, an environment that moves git) is
 * `undefined`, and the caller asks git.
 */

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** With any of these set, git looks somewhere else than the folders above. */
const MOVES_GIT = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_CEILING_DIRECTORIES']

/** The git directory `.git` names: itself, or the one a linked worktree or submodule points at. */
function gitDirectory(folder: string): string | 'none' | undefined {
	const dot = join(folder, '.git')
	try {
		if (statSync(dot).isDirectory()) return dot
		const named = /^gitdir:\s*(.+?)\s*$/mu.exec(readFileSync(dot, 'utf8'))?.[1]
		return named ? resolve(folder, named) : undefined
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : undefined
	}
}

/**
 * Whether a failed `git` call says git will not work in this folder because another account owns it
 * (`safe.directory`). The `HEAD` file is readable there all the same.
 */
export function gitRefusesFolder(error: unknown): boolean {
	const failure = error as { stderr?: unknown; message?: unknown } | null
	return /dubious ownership|safe\.directory/u.test(
		`${String(failure?.stderr ?? '')} ${String(failure?.message ?? '')}`,
	)
}

export function headBranch(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
	if (MOVES_GIT.some((name) => env[name] !== undefined)) return undefined
	try {
		// git looks upward from where the folder really is, and from nowhere if it is gone.
		let folder = realpathSync(cwd)
		if (!statSync(folder).isDirectory()) return undefined
		for (;;) {
			const gitDir = gitDirectory(folder)
			if (gitDir === undefined) return undefined
			if (gitDir !== 'none') {
				// Without these git does not take it for a repository and looks further up.
				const whole =
					existsSync(join(gitDir, 'commondir')) ||
					(existsSync(join(gitDir, 'objects')) && existsSync(join(gitDir, 'refs')))
				if (!whole) return undefined
				const head = readFileSync(join(gitDir, 'HEAD'), 'utf8')
				const name = /^ref: refs\/heads\/([^\r\n]+)\r?\n?$/u.exec(head)?.[1]
				// A reftable repository keeps this name in the file and the real one elsewhere.
				return name === '.invalid' ? undefined : name
			}
			// A folder shaped like a bare repository is for git to judge.
			if (existsSync(join(folder, 'HEAD')) && existsSync(join(folder, 'objects'))) return undefined
			const parent = dirname(folder)
			// git does not look past the edge of a filesystem.
			if (parent === folder || statSync(parent).dev !== statSync(folder).dev) return undefined
			folder = parent
		}
	} catch {
		return undefined
	}
}
