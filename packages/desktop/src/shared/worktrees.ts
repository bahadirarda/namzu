/** What the window and the main process say to each other about the worktrees Namzu made. */

/** Why a message stayed in the box once: the new worktree's setup command failed. */
export const WORKTREE_SETUP_UNSENT =
	'The worktree’s setup failed, so your message wasn’t sent. Send it again to go on without it.'
/** The same where no message waited: a worktree put back, or one a conversation moved into. */
export const WORKTREE_SETUP_FAILED = 'The worktree is ready, but its setup command failed.'

/** One worktree, and what deleting it would lose. */
export interface WorktreeEntry {
	/** The project whose engine listed it, which a deletion goes through. */
	projectId: string
	project: string
	name: string
	path: string
	/** Absent while it is on no branch. */
	branch?: string
	/** The conversations that work in it, by the names this app has for them. */
	conversations: { id: string; title: string }[]
	/** Files not committed anywhere. */
	changed: string[]
	/** Files and folders Git ignores. */
	ignored: string[]
	/** Other Git repositories inside it: a worktree that holds one is not deleted. */
	repositories: string[]
	unfinished: boolean
	/** Commits no branch holds. */
	unheld: boolean
	/** Those commits, each its short id and subject. */
	commits: string[]
	inUse: boolean
	/** The project is open in it. */
	current: boolean
	/** Names the state shown, given back with a deletion. */
	token: string
}

export interface WorktreeInventory {
	worktrees: WorktreeEntry[]
	/** Projects whose worktrees could not be read. */
	unread: string[]
}

/** A project's setup command for new worktrees. */
export interface WorktreeSetup {
	command: string
	/** Git tracks this computer's settings file there, so it cannot be saved from here. */
	tracked?: true
	/** The command waits for approval. */
	waiting?: { key: string; fingerprint: string }
}

type Row = Record<string, unknown>
const row = (value: unknown): Row | undefined =>
	value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : undefined
const names = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** One row of an engine's list, with the ids it names; undefined when it cannot be read. */
export function readListedWorktree(value: unknown):
	| (Omit<WorktreeEntry, 'projectId' | 'project' | 'conversations' | 'inUse'> & {
			conversations: string[]
			holders: string[]
	  })
	| undefined {
	const found = row(value)
	const losses = row(found?.losses)
	if (
		!found ||
		!losses ||
		typeof found.name !== 'string' ||
		typeof found.path !== 'string' ||
		!found.path ||
		typeof found.token !== 'string'
	)
		return undefined
	return {
		name: found.name,
		path: found.path,
		...(typeof found.branch === 'string' ? { branch: found.branch } : {}),
		conversations: names(found.conversations),
		holders: names(found.holders),
		changed: names(losses.changed),
		ignored: names(losses.ignored),
		repositories: names(losses.repositories),
		unfinished: losses.unfinished === true,
		unheld: losses.unheld === true,
		commits: names(losses.commits),
		current: found.current === true,
		token: found.token,
	}
}

export function readWorktreeSetup(value: unknown): WorktreeSetup | undefined {
	const found = row(value)
	if (!found || typeof found.command !== 'string') return undefined
	const waiting = row(found.waiting)
	return {
		command: found.command,
		...(found.tracked === true ? { tracked: true as const } : {}),
		...(typeof waiting?.key === 'string' && typeof waiting.fingerprint === 'string'
			? { waiting: { key: waiting.key, fingerprint: waiting.fingerprint } }
			: {}),
	}
}
