import { useEffect, useState, useSyncExternalStore } from 'react'
import type { DesktopApi, ProjectBranchView } from '../shared/protocol.js'
import { POLL_FAILURE_LIMIT } from './failing-poll.js'

/** How long a pull request answer stays before the next look while nothing is running. */
export const PULL_REQUEST_POLL_MS = 90_000

export interface PullRequestState {
	/** Said beside the number; absent when there is nothing to add. */
	word?: string
	/** The same in full, for the tooltip and a screen reader. */
	detail?: string
	tone?: 'failed' | 'waiting' | 'passed'
	/** What Fix writes in the box; absent when there is nothing to fix. */
	fix?: string
}

/**
 * What the pull request chip says beyond its number. Nothing is judged while a reply runs, since it
 * may be changing the very commit that was judged, or from an answer GitHub did not just give.
 */
export function pullRequestState(found: ProjectBranchView, running: boolean): PullRequestState {
	const { pr, branch } = found
	if (!pr) return {}
	if (found.unread)
		return {
			word: 'may be out of date',
			detail: 'GitHub could not be asked just now, so this may be out of date',
		}
	if (running) return {}
	const failing = pr.checks === 'failing'
	const subject = `#${pr.number}${branch ? ` (branch ${branch})` : ''}`
	if (pr.conflicting && failing)
		return {
			word: 'conflicts, checks failed',
			detail: 'it has merge conflicts and its checks failed',
			tone: 'failed',
			fix: `Pull request ${subject} has merge conflicts with its base branch and failing checks. Resolve the conflicts, then find out why the checks fail and fix that.`,
		}
	if (pr.conflicting)
		return {
			word: 'conflicts',
			detail: 'it has merge conflicts with its base branch',
			tone: 'failed',
			fix: `Pull request ${subject} has merge conflicts with its base branch. Resolve them.`,
		}
	if (failing)
		return {
			word: 'checks failed',
			detail: 'its checks failed',
			tone: 'failed',
			fix: `The checks on pull request ${subject} are failing. Find out why and fix it.`,
		}
	if (pr.checks === 'pending')
		return { word: 'checks running', detail: 'its checks are still running', tone: 'waiting' }
	if (pr.checks === 'passing')
		return { word: 'checks passed', detail: 'its checks passed', tone: 'passed' }
	if (pr.checks === 'outdated')
		return {
			word: 'checks not current',
			detail: 'GitHub checked a different commit than the one checked out here',
		}
	return {}
}

/** Commits made from the app, by project: each one moves what the checks were about. */
const commitsMade = new Map<string, number>()
const commitListeners = new Set<() => void>()

/** A commit was made in this project: every pane showing it asks again. */
export function noteProjectCommit(projectId: string): void {
	commitsMade.set(projectId, (commitsMade.get(projectId) ?? 0) + 1)
	for (const listener of commitListeners) listener()
}

/** The branch a project was last switched to from the app, and the count that switch made. */
const switches = new Map<string, { branch: string; at: number }>()

/**
 * The branch was switched from the app: the new name is shown at once, without the other branch's
 * pull request, and every pane showing the project asks again.
 */
export function noteProjectSwitch(projectId: string, branch: string): void {
	switches.set(projectId, { branch, at: (commitsMade.get(projectId) ?? 0) + 1 })
	noteProjectCommit(projectId)
}

/** Moves on each time a commit or a switch made from the app moved this project's repository. */
export function useProjectMoves(projectId: string | undefined): number {
	return useSyncExternalStore(
		onCommit,
		() => commitsMade.get(projectId ?? '') ?? 0,
		() => 0,
	)
}

const onCommit = (listener: () => void) => {
	commitListeners.add(listener)
	return () => {
		commitListeners.delete(listener)
	}
}

/** The same branch and pull request, with what was judged about its old commit taken away. */
function withoutVerdict(view: ProjectBranchView | null): ProjectBranchView | null {
	if (!view?.pr) return view
	const { checks: _checks, conflicting: _conflicting, ...pr } = view.pr
	return { ...view, pr }
}

/** An answer that could not reach GitHub keeps the pull request already known for the same branch. */
export function carryPullRequest(
	before: ProjectBranchView | null,
	after: ProjectBranchView | null,
): ProjectBranchView | null {
	if (!after?.unread || after.pr || !before?.pr || before.branch !== after.branch) return after
	return { ...after, pr: before.pr }
}

interface Listening {
	addEventListener(type: string, listener: () => void): void
	removeEventListener(type: string, listener: () => void): void
}

/**
 * Looks now and then every `PULL_REQUEST_POLL_MS`, one look at a time; the slow poll leaves a
 * failing look (one that threw, or could not reach GitHub) alone after `POLL_FAILURE_LIMIT` in a row,
 * and the window coming back (focus, or visible again) forgets the failures and looks at once.
 * Returns the function that ends it.
 */
export function startPullRequestLook(options: {
	look: () => Promise<ProjectBranchView | null>
	onFound: (found: ProjectBranchView | null) => void
	document: Listening & { visibilityState: string }
	window: Listening
}): () => void {
	let current = true
	let failures = 0
	let asking = false
	const read = () => {
		if (asking || options.document.visibilityState === 'hidden') return
		asking = true
		void options.look().then(
			(found) => {
				asking = false
				failures = found?.unread ? failures + 1 : 0
				if (current) options.onFound(found)
			},
			() => {
				asking = false
				failures += 1
				if (current) options.onFound(null)
			},
		)
	}
	const back = () => {
		failures = 0
		read()
	}
	read()
	const timer = setInterval(() => {
		if (failures < POLL_FAILURE_LIMIT) read()
	}, PULL_REQUEST_POLL_MS)
	options.document.addEventListener('visibilitychange', back)
	options.window.addEventListener('focus', back)
	return () => {
		current = false
		clearInterval(timer)
		options.document.removeEventListener('visibilitychange', back)
		options.window.removeEventListener('focus', back)
	}
}

/**
 * The branch of a project and its pull request, for the composer footer. It asks when the project
 * opens, when a reply ends (an agent may have switched branches or pushed), and then on a slow
 * interval while the window is visible. Never while a reply runs. A look that fails outright shows
 * nothing; one that only could not reach GitHub keeps the earlier answer and says it may be old.
 */
export function usePullRequest(
	api: Pick<DesktopApi, 'projectPr'> | undefined,
	projectId: string | undefined,
	options: { enabled: boolean; running: boolean },
): ProjectBranchView | null {
	const [found, setFound] = useState<{ projectId: string; view: ProjectBranchView | null }>()
	const lookup = api?.projectPr
	const { enabled, running } = options
	const commits = useProjectMoves(projectId)
	useEffect(() => {
		if (!enabled || !lookup || !projectId || running) return
		const switched = switches.get(projectId)
		if (switched?.at === commits) setFound({ projectId, view: { branch: switched.branch } })
		// A reply or a commit may have moved the branch: an earlier verdict is not shown meanwhile.
		else setFound((before) => before && { ...before, view: withoutVerdict(before.view) })
		return startPullRequestLook({
			look: () => Promise.resolve(lookup(projectId)),
			onFound: (view) =>
				setFound((before) => ({
					projectId,
					view: carryPullRequest(before?.projectId === projectId ? before.view : null, view),
				})),
			document,
			window,
		})
	}, [enabled, lookup, projectId, running, commits])
	return enabled && found && found.projectId === projectId ? found.view : null
}
