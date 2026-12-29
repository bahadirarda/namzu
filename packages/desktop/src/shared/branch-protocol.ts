/**
 * What the Namzu host says about the branches of a project's repository and about a switch between
 * them, read before anything trusts it. The desktop half of
 * `packages/cli/src/commands/desktop-host-branch.ts`.
 */

export const BRANCHES_METHOD = 'namzu/project/branches'
export const SWITCH_BRANCH_METHOD = 'namzu/project/switch-branch'
export const WORKTREE_BASE_METHOD = 'namzu/project/worktree-base'

/** What a new conversation's Worktree switch needs of the repository, and no more. */
export interface WorktreeBaseView {
	/** Null in a repository with no commit yet. */
	commit: string | null
	/** Where a new worktree starts when no branch is picked and the settings name the default one. */
	startsFrom?: string
}

export interface ProjectBranchesView {
	/** Null when no branch is checked out. */
	current: string | null
	/** Null in a repository with no commit yet. */
	commit: string | null
	/** Local branches, the most recently committed first. */
	branches: { name: string; elsewhere?: string }[]
	truncated: boolean
	/** Files changed, staged or new and not ignored, in the whole work tree. */
	uncommitted: number
	/** Which files those are, as one value; an older engine sends none. */
	changes?: string
	/** With no branch checked out: commits here that no branch or tag holds. */
	unreferenced?: number
	/** Why no branch can be switched to or created just now. */
	blocked?: string
	/** Where a new worktree starts when no branch is picked and the settings name the default one. */
	startsFrom?: string
}

export interface BranchSwitchRequestView {
	branch: string
	create: boolean
	/** What the list was made on; a repository that moved or gained changes since is not switched. */
	from: { branch: string | null; commit: string | null; changes?: string }
}

export type BranchSwitchOutcomeView =
	| { ok: true; branch: string; note?: string }
	| { ok: false; reason: string }

const MAX_BRANCHES = 500
const name = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= 1_024
const count = (value: unknown): value is number =>
	Number.isSafeInteger(value) && (value as number) >= 0

export function readProjectBranches(value: unknown): ProjectBranchesView | null {
	const raw = value as Record<string, unknown> | null
	if (
		!raw ||
		typeof raw !== 'object' ||
		(raw.current !== null && !name(raw.current)) ||
		(raw.commit !== null && !name(raw.commit)) ||
		!Array.isArray(raw.branches) ||
		raw.branches.length > MAX_BRANCHES ||
		typeof raw.truncated !== 'boolean' ||
		!count(raw.uncommitted) ||
		(raw.unreferenced !== undefined && !count(raw.unreferenced)) ||
		(raw.blocked !== undefined && !name(raw.blocked))
	)
		return null
	const branches: ProjectBranchesView['branches'] = []
	for (const item of raw.branches as Record<string, unknown>[]) {
		if (!item || !name(item.name)) return null
		if (item.elsewhere !== undefined && typeof item.elsewhere !== 'string') return null
		branches.push({
			name: item.name,
			...(item.elsewhere ? { elsewhere: (item.elsewhere as string).slice(0, 4_096) } : {}),
		})
	}
	return {
		current: raw.current as string | null,
		commit: raw.commit as string | null,
		branches,
		truncated: raw.truncated,
		uncommitted: raw.uncommitted,
		...(name(raw.changes) ? { changes: raw.changes } : {}),
		...(raw.unreferenced === undefined ? {} : { unreferenced: raw.unreferenced as number }),
		...(raw.blocked === undefined ? {} : { blocked: raw.blocked as string }),
		...(name(raw.startsFrom) ? { startsFrom: raw.startsFrom } : {}),
	}
}

/** Null where there can be no worktree; undefined where the answer is not one. */
export function readWorktreeBase(value: unknown): WorktreeBaseView | null | undefined {
	if (value === null) return null
	const raw = value as Record<string, unknown> | undefined
	if (!raw || typeof raw !== 'object' || !name(raw.commit)) return undefined
	return { commit: raw.commit, ...(name(raw.startsFrom) ? { startsFrom: raw.startsFrom } : {}) }
}

export function readBranchSwitch(value: unknown): BranchSwitchOutcomeView | null {
	const raw = value as Record<string, unknown> | null
	if (!raw || typeof raw !== 'object') return null
	const said = (text: unknown) => (typeof text === 'string' ? text.slice(0, 4_000) : '')
	if (raw.ok === true && name(raw.branch))
		return { ok: true, branch: raw.branch, ...(raw.note ? { note: said(raw.note) } : {}) }
	if (raw.ok === false && said(raw.reason)) return { ok: false, reason: said(raw.reason) }
	return null
}
