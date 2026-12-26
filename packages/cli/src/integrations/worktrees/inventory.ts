/**
 * The worktrees Namzu made in a project's repository, each with what removing it would lose,
 * and removing one the person asked to delete. Nothing is removed that they were not shown:
 * a removal names the state it was shown in and is refused when that has changed.
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { hostGitEnv } from '@namzu/sdk'
import { closeSessions, openSessions } from '../sessions/store.js'
import { WORKTREE_OWNER_FILE } from '../subagents/worktree-driver.js'
import { branchOn, noteBranch, readCheckoutRecord } from './conversation-checkout.js'
import { stampOf } from './copied-files.js'
import { type ManagedWorktrees, type WorktreeLosses, openManagedWorktrees } from './managed.js'

const run = promisify(execFile)

export interface ListedWorktree {
	readonly name: string
	readonly path: string
	/** The branch it is on; none while detached. */
	readonly branch?: string
	/** The conversations that work in it, or that asked for it. */
	readonly conversations: readonly string[]
	readonly losses: WorktreeLosses
	/** Who is working in it now, by the ids they hold it under. */
	readonly holders: readonly string[]
	/** The project is open in this one, so it cannot be removed from here. */
	readonly current?: true
	/** Names the state above; a removal gives it back. */
	readonly token: string
}

export interface InventoryOptions {
	readonly stateRoot?: string
}

async function git(cwd: string, ...args: string[]): Promise<string> {
	const { stdout } = await run('git', ['-C', cwd, ...args], {
		env: hostGitEnv(),
	})
	return stdout.trim()
}

type Recorded = Map<string, { id: string; dir: string; hook: boolean }[]>

/** The sessions of the project recorded in each worktree, by its real path. */
async function recorded(cwd: string, options: InventoryOptions): Promise<Recorded> {
	const sessions = await openSessions(cwd, options)
	const projectDir = sessions.paths.projectDir()
	closeSessions(sessions)
	const found: Recorded = new Map()
	if (!existsSync(projectDir)) return found
	for (const entry of readdirSync(projectDir, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue
		const dir = join(projectDir, entry.name)
		try {
			const checkout = readCheckoutRecord(dir)
			if (!checkout) continue
			const path = await realpath(checkout.path).catch(() => checkout.path)
			found.set(path, [
				...(found.get(path) ?? []),
				{ id: entry.name, dir, hook: checkout.hook === true },
			])
		} catch {
			// A record nobody can read names no worktree to show it under.
		}
	}
	return found
}

/** The conversation that asked for a thread's worktree, from the record beside it. */
async function askedBy(path: string): Promise<string | undefined> {
	try {
		const admin = await git(path, 'rev-parse', '--absolute-git-dir')
		const owner = JSON.parse(readFileSync(join(admin, WORKTREE_OWNER_FILE), 'utf8')) as {
			leadSessionId?: unknown
		}
		return typeof owner.leadSessionId === 'string' ? owner.leadSessionId : undefined
	} catch {
		return undefined
	}
}

function within(folder: string, root: string): boolean {
	const below = relative(root, folder)
	return below !== '..' && !below.startsWith(`..${sep}`) && !isAbsolute(below)
}

async function described(
	managed: ManagedWorktrees,
	label: string,
	listedPath: string,
	sessions: Recorded,
	here: string,
) {
	const path = await realpath(listedPath)
	const losses = await managed.losses(path)
	const head = await git(path, 'rev-parse', 'HEAD')
	const branch = await branchOn(path)
	const lead = await askedBy(path)
	const conversations = [
		...new Set([...(sessions.get(path) ?? []).map((row) => row.id), ...(lead ? [lead] : [])]),
	]
	// Where Git keeps it, made anew with each worktree: one put in its place reads differently.
	const admin = await lstat(await git(path, 'rev-parse', '--absolute-git-dir'))
	const token = createHash('sha256')
		.update(
			JSON.stringify([
				head,
				branch ?? null,
				losses.changed,
				losses.ignored,
				losses.repositories,
				losses.unfinished,
				losses.unheld,
				[admin.ino, admin.birthtimeMs],
				await stampOf(path, [...losses.changed, ...losses.ignored]),
				// What is staged, by content: a working file can stand still while that changes.
				await git(path, 'status', '--porcelain=v2'),
			]),
		)
		.digest('hex')
		.slice(0, 32)
	const worktree: ListedWorktree = {
		name: label,
		path,
		...(branch ? { branch } : {}),
		conversations,
		losses: {
			changed: losses.changed,
			ignored: losses.ignored,
			repositories: losses.repositories,
			unfinished: losses.unfinished,
			unheld: losses.unheld,
			commits: losses.commits,
		},
		holders: (await managed.holders(label)).map((hold) => hold.holder),
		...(within(here, path) ? { current: true as const } : {}),
		token,
	}
	return { worktree, losses }
}

/**
 * The worktrees Namzu made: those on a branch of their own name, and those a conversation is
 * recorded in, which the person may since have switched to another branch or detached.
 */
async function candidates(
	managed: ManagedWorktrees,
	sessions: Recorded,
): Promise<{ label: string; path: string }[]> {
	const found = new Map<string, string>()
	for (const row of await managed.list()) {
		const path = await realpath(row.path).catch(() => row.path)
		// One a hook made is the hook's to remove, wherever it was put.
		if (!sessions.get(path)?.some((session) => session.hook)) found.set(path, row.label)
	}
	const root = await realpath(managed.worktreesDir).catch(() => undefined)
	if (root) {
		const registered = new Set<string>()
		for (const line of (await git(managed.repoRoot, 'worktree', 'list', '--porcelain')).split('\n'))
			if (line.startsWith('worktree ')) {
				const at = line.slice('worktree '.length)
				registered.add(await realpath(at).catch(() => at))
			}
		for (const [path, rows] of sessions)
			if (
				!found.has(path) &&
				registered.has(path) &&
				dirname(path) === root &&
				/^[a-z0-9][a-z0-9-]{0,63}$/.test(basename(path)) &&
				rows.some((row) => !row.hook)
			)
				found.set(path, basename(path))
	}
	return [...found]
		.map(([path, label]) => ({ path, label }))
		.sort((a, b) => a.label.localeCompare(b.label))
}

/** The worktrees Namzu made in the repository `cwd` is in, by name. None outside Git. */
export async function listWorktrees(
	cwd: string,
	options: InventoryOptions = {},
): Promise<ListedWorktree[]> {
	const here = await realpath(cwd)
	const managed = await openManagedWorktrees(here, options)
	const sessions = await recorded(here, options)
	const found: ListedWorktree[] = []
	for (const item of await candidates(managed, sessions)) {
		try {
			found.push((await described(managed, item.label, item.path, sessions, here)).worktree)
		} catch {
			// One that cannot be read cannot be said to lose nothing: it is not offered.
		}
	}
	return found
}

export class WorktreeKept extends Error {
	override readonly name = 'WorktreeKept'
}

/**
 * Deletes the worktree at `path` in the state `token` names. Uncommitted and ignored files in
 * it go with it: the person was shown them. Its branch, and the conversations, stay.
 */
export async function deleteListedWorktree(
	cwd: string,
	request: { readonly path: string; readonly token: string },
	options: InventoryOptions = {},
): Promise<void> {
	const here = await realpath(cwd)
	const managed = await openManagedWorktrees(here, options)
	const sessions = await recorded(here, options)
	const wanted = await realpath(request.path).catch(() => request.path)
	const item = (await candidates(managed, sessions)).find((row) => row.path === wanted)
	if (!item) throw new WorktreeKept('That is not a worktree Namzu made for this project.')
	const { worktree, losses } = await described(managed, item.label, item.path, sessions, here)
	if (worktree.current) throw new WorktreeKept('This project is open in that worktree.')
	if (worktree.holders.length > 0) throw new WorktreeKept('Something is still working in it.')
	if (worktree.losses.repositories.length > 0)
		throw new WorktreeKept(
			`It holds another Git repository (${worktree.losses.repositories.join(', ')}), so it can’t be removed safely.`,
		)
	if (worktree.token !== request.token)
		throw new WorktreeKept('The worktree changed since it was shown. Look at it again.')
	await managed.deleteShown(worktree.path, losses)
	// Restoring a conversation's worktree goes back to the branch it was on.
	if (worktree.branch === undefined) return
	for (const { dir } of sessions.get(worktree.path) ?? []) {
		const checkout = readCheckoutRecord(dir)
		if (checkout) await noteBranch([dir], checkout, worktree.branch)
	}
}
