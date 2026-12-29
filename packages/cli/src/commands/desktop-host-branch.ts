/**
 * The branches of the project's repository for Desktop's menu under the message box, and the two
 * writes it offers: switch to a branch, and create one from the current commit and switch to it.
 *
 * A write carries the branch, commit and changed files the list was made on, so a repository that
 * moved since, or gained a change the person was not told of, is not switched. git does the switch itself with nothing forced: it refuses where a change not yet
 * committed or a file git does not track would be overwritten, and its reason is passed on. The
 * person's checkout hooks run; their global settings for guessing, tracking and submodules are held
 * off so the switch does only what was asked.
 */
import { createHash } from 'node:crypto'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { IN_PROGRESS } from './desktop-commit.js'
import { git, reasonOf } from './desktop-host-stage.js'

export const BRANCHES_METHOD = 'namzu/project/branches'
export const SWITCH_BRANCH_METHOD = 'namzu/project/switch-branch'
export const WORKTREE_BASE_METHOD = 'namzu/project/worktree-base'

/** The most branches listed, newest commit first. */
const BRANCHES_MAX = 500

export interface ProjectBranches {
	/** Null when no branch is checked out. */
	current: string | null
	/** Null in a repository with no commit yet. */
	commit: string | null
	/** Local branches, the most recently committed first. */
	branches: { name: string; elsewhere?: string }[]
	truncated: boolean
	/** Files changed, staged or new and not ignored, in the whole work tree. */
	uncommitted: number
	/** Which files those are, as one value; sent back with a switch. */
	changes: string
	/** With no branch checked out: commits here that no branch or tag holds. */
	unreferenced?: number
	/** Why no branch can be switched to or created just now. */
	blocked?: string
	/** Where a new worktree starts when no branch is picked and the settings name the default one. */
	startsFrom?: string
}

export interface SwitchRequest {
	branch: string
	create: boolean
	/** The branch, commit and changed files the person was shown. */
	from: { branch: string | null; commit: string | null; changes?: string }
}

export type SwitchOutcome =
	| { ok: true; branch: string; note?: string }
	| { ok: false; reason: string }

const read = (args: string[], cwd: string): Promise<string> =>
	git(args, cwd).then(({ data }) => data.toString('utf8').replace(/\r?\n$/u, ''))

/** The checked-out branch and commit; either may be missing. */
async function headOf(cwd: string): Promise<SwitchRequest['from']> {
	const orNull = (args: string[]) =>
		read(args, cwd).then(
			(value) => value || null,
			() => null,
		)
	const ref = await orNull(['symbolic-ref', '-q', 'HEAD'])
	return {
		branch: ref?.replace(/^refs\/heads\//u, '') ?? null,
		commit: await orNull(['rev-parse', '-q', '--verify', 'HEAD']),
	}
}

async function blockedBy(cwd: string): Promise<string | undefined> {
	if ((await read(['ls-files', '-u', '--', ':/'], cwd)) !== '')
		return 'Some files have conflicts. Resolve them first.'
	const dir = await read(['rev-parse', '--absolute-git-dir'], cwd)
	for (const name of IN_PROGRESS)
		if (
			await access(join(dir, name)).then(
				() => true,
				() => false,
			)
		)
			return 'A merge, rebase, cherry-pick or revert is in progress here. Finish it first.'
	return undefined
}

/** Every file changed, staged or new and not ignored: how many, and which as one value. */
async function changesOf(cwd: string): Promise<{ count: number; changes: string }> {
	const { data } = await git(
		[
			'status',
			'--porcelain=v1',
			'-z',
			'--no-renames',
			'--untracked-files=all',
			'--ignore-submodules=none',
		],
		cwd,
	)
	const paths = data
		.toString('utf8')
		.split('\0')
		.filter(Boolean)
		.map((entry) => entry.slice(3))
		.sort()
	return {
		count: paths.length,
		changes: createHash('sha256').update(paths.join('\0')).digest('hex'),
	}
}

/**
 * The remote's default branch as this clone records it, for a label: the remote is not asked, and
 * making the worktree fetches it.
 */
export async function recordedDefaultBranch(cwd: string): Promise<string | undefined> {
	const named = await read(
		['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'],
		cwd,
	).catch(() => '')
	if (named.startsWith('origin/')) return named
	for (const name of ['main', 'master'])
		if (
			await read(['rev-parse', '-q', '--verify', `refs/remotes/origin/${name}`], cwd).then(
				() => true,
				() => false,
			)
		)
			return `origin/${name}`
	return undefined
}

/**
 * The commit a new worktree could be made from; null where there can be none, which is a folder
 * outside a work tree or a repository with no commit yet. One `git` call: this is asked each time
 * a new conversation is shown, while the list of branches is read only when its menu opens.
 */
export async function worktreeBase(cwd: string): Promise<{ commit: string } | null> {
	const said = await read(['rev-parse', '--is-inside-work-tree', 'HEAD'], cwd).catch(() => '')
	const [inside, commit] = said.split(/\r?\n/u)
	return inside === 'true' && commit ? { commit } : null
}

/** Null where the folder is not in a work tree. */
export async function projectBranches(cwd: string): Promise<ProjectBranches | null> {
	const inside = await read(['rev-parse', '--is-inside-work-tree'], cwd).catch(() => '')
	if (inside !== 'true') return null
	const head = await headOf(cwd)
	const [listed, status, blocked] = await Promise.all([
		read(
			[
				'for-each-ref',
				`--count=${BRANCHES_MAX + 1}`,
				'--sort=-committerdate',
				'--format=%(refname)%00%(worktreepath)',
				'refs/heads',
			],
			cwd,
		),
		changesOf(cwd),
		blockedBy(cwd),
	])
	const branches = listed
		.split('\n')
		.filter(Boolean)
		.map((line) => {
			const [ref = '', worktree = ''] = line.split('\0')
			const name = ref.replace(/^refs\/heads\//u, '')
			return { name, ...(worktree && name !== head.branch ? { elsewhere: worktree } : {}) }
		})
	const unreferenced =
		head.branch === null && head.commit
			? Number(
					await read(
						['rev-list', '--count', 'HEAD', '--not', '--branches', '--tags', '--remotes'],
						cwd,
					),
				)
			: 0
	return {
		current: head.branch,
		commit: head.commit,
		branches: branches.slice(0, BRANCHES_MAX),
		truncated: branches.length > BRANCHES_MAX,
		uncommitted: status.count,
		changes: status.changes,
		...(unreferenced > 0 ? { unreferenced } : {}),
		...(blocked ? { blocked } : {}),
	}
}

const refused = (reason: string): SwitchOutcome => ({ ok: false, reason })

/** Switches to a branch, or creates one here and switches to it. Never forced. */
export async function switchProjectBranch(
	cwd: string,
	request: SwitchRequest,
): Promise<SwitchOutcome> {
	const { branch, create, from } = request
	// A leading dash would be read as an option, and git's own check expands shorthand names.
	const usable =
		!branch.startsWith('-') &&
		branch !== 'HEAD' &&
		(await git(['check-ref-format', `refs/heads/${branch}`], cwd).then(
			() => true,
			() => false,
		))
	if (!usable) return refused(`“${branch}” cannot be used as a branch name.`)
	const head = await headOf(cwd)
	if (head.branch !== from.branch || head.commit !== from.commit)
		return refused('The repository changed since this list was made. Look again.')
	const blocked = await blockedBy(cwd)
	if (blocked) return refused(blocked)
	// An application that sends none is an older one, which was told a count only.
	if (from.changes !== undefined && (await changesOf(cwd)).changes !== from.changes)
		return refused('Files changed since this list was made. Look again.')
	const names = (await read(['for-each-ref', '--format=%(refname)', 'refs/heads'], cwd))
		.split('\n')
		.map((ref) => ref.replace(/^refs\/heads\//u, ''))
	if (create) {
		// Some disks keep two names that differ only by letter case in one file.
		const taken = [...names, ...(head.branch ? [head.branch] : [])].find(
			(name) => name.toLowerCase() === branch.toLowerCase(),
		)
		if (taken !== undefined) return refused(`A branch named ${taken} already exists.`)
	} else if (!names.includes(branch)) {
		return refused(`There is no branch named ${branch} any more.`)
	}
	try {
		await git(
			[
				'switch',
				'--no-guess',
				'--no-recurse-submodules',
				'--no-overwrite-ignore',
				...(create ? ['--no-track', '-c', branch] : [branch]),
			],
			cwd,
			{ write: true },
		)
	} catch (error) {
		const reason = reasonOf(error, 'Git could not switch branches.')
		// A checkout hook that fails does so after the branch has changed.
		if ((await headOf(cwd)).branch === branch) return { ok: true, branch, note: reason }
		return refused(reason)
	}
	return { ok: true, branch }
}
