import { execFile } from 'node:child_process'
import { mkdir, readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'

export const NEW_PROJECT_NAME = 'New project'
const SUFFIX_LIMIT = 1000

export interface NewProjectDeps {
	/** The person's Documents folder. */
	documents: string
	mkdir?: (path: string, options: { recursive: boolean }) => Promise<unknown>
	/** Runs `git init` in the folder; a rejection (git missing, any failure) is ignored. */
	git?: (cwd: string) => Promise<void>
	/** Leave `git init` to the caller (`initNewProjectGit`), so the folder is returned at once. */
	deferGit?: boolean
}

/** `git init` is a convenience: past this long it is given up on, never waited for. */
const GIT_INIT_TIMEOUT_MS = 5_000

/** Folders this process handed out and has not given back, so a racing create never adopts one. */
const claimed = new Set<string>()

/**
 * True when the folder is empty, or holds only a `.git` that has no commit yet: what an earlier
 * create that failed before the project was registered leaves behind. Anything else is the
 * person's data and is never reused or removed.
 */
async function isLeftover(path: string): Promise<boolean> {
	try {
		const entries = await readdir(path)
		if (entries.length === 0) return true
		if (entries.length !== 1 || entries[0] !== '.git') return false
		const git = join(path, '.git')
		const inside = await readdir(git)
		if (inside.includes('packed-refs')) return false
		const heads = await readdir(join(git, 'refs', 'heads')).catch(() => [] as string[])
		return heads.length === 0
	} catch {
		return false
	}
}

/**
 * Gives back a folder `createNewProject` made when the project could not be registered. Removes
 * only that exact folder, and only while it is still empty or holds a fresh `.git` with no commit.
 */
export async function discardNewProject(path: string): Promise<boolean> {
	claimed.delete(path)
	if (!(await isLeftover(path))) return false
	try {
		await rm(join(path, '.git'), { recursive: true, force: true })
		await rmdir(path)
		return true
	} catch {
		return false
	}
}

function gitInit(cwd: string): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile('git', ['init'], { cwd, timeout: GIT_INIT_TIMEOUT_MS, windowsHide: true }, (error) =>
			error ? reject(error) : resolve(),
		)
	})
}

/**
 * Runs `git init` in a folder `createNewProject` made. Never rejects: a project without git is
 * still a project. Answers whether git initialized, so the caller can record it.
 */
export async function initNewProjectGit(
	path: string,
	git: (cwd: string) => Promise<void> = gitInit,
): Promise<boolean> {
	try {
		await git(path)
		return true
	} catch {
		return false
	}
}

/**
 * Creates `Documents/Namzu/New project`, or `New project 2`, `New project 3`… when taken, and
 * initializes git there when git is available. The leaf is created without `recursive` so two
 * windows racing for the same name cannot share a folder: the loser gets EEXIST and moves on.
 */
export async function createNewProject(deps: NewProjectDeps): Promise<string> {
	const make = deps.mkdir ?? ((path, options) => mkdir(path, options))
	const parent = join(deps.documents, 'Namzu')
	await make(parent, { recursive: true })
	for (let n = 1; n <= SUFFIX_LIMIT; n++) {
		const path = join(parent, n === 1 ? NEW_PROJECT_NAME : `${NEW_PROJECT_NAME} ${n}`)
		if (claimed.has(path)) continue
		// Claimed before the first await: a create running at the same moment must not see
		// this folder as an empty leftover and take it too.
		claimed.add(path)
		try {
			await make(path, { recursive: false })
		} catch (failure) {
			if ((failure as NodeJS.ErrnoException).code !== 'EEXIST') {
				claimed.delete(path)
				throw failure
			}
			// A leftover from a create that never registered its project is taken over, so the
			// numbering heals. A folder with anything else in it is skipped, as before.
			if (!(await isLeftover(path))) {
				claimed.delete(path)
				continue
			}
		}
		if (!deps.deferGit) await initNewProjectGit(path, deps.git)
		return path
	}
	throw new ExpectedHostAnswer(
		`Every name from "${NEW_PROJECT_NAME}" to "${NEW_PROJECT_NAME} ${SUFFIX_LIMIT}" is taken in ${parent}.`,
	)
}
