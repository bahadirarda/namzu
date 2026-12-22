import { type PrInfo, type RunCommand, lookupPr, runCommand } from '../tui/pr-status.js'

/** The pull request of the project's branch, as Desktop's footer shows it. */
export type ProjectPrView = Pick<PrInfo, 'number' | 'url' | 'review' | 'checks' | 'conflicting'>

export interface ProjectBranchPr {
	pr: ProjectPrView | null
	/** The branch the lookup read; left out on a detached head or outside a repository. */
	branch?: string
	/** `gh` could not answer this time, so no pull request here means nothing about the branch. */
	unread?: true
}

/**
 * Reads the branch, and its pull request with checks through `gh`, by the terminal footer's lookup
 * (`lookupPr`). Anything the footer would turn into a hint (`gh` missing or signed out) is silence
 * here: Desktop shows the branch without a pull request.
 */
export async function projectBranchPr(
	cwd: string,
	run: RunCommand = runCommand,
): Promise<ProjectBranchPr> {
	const found = await lookupPr(run, cwd, { checks: true })
	let pr: ProjectPrView | null = null
	if (found.state.kind === 'pr') {
		const { number, url, review, checks, conflicting } = found.state
		pr = {
			number,
			url,
			review,
			...(checks ? { checks } : {}),
			...(conflicting ? { conflicting } : {}),
		}
	}
	return {
		pr,
		...(found.branch ? { branch: found.branch } : {}),
		...(found.failed ? { unread: true as const } : {}),
	}
}

/** The pull request alone. */
export async function projectPr(
	cwd: string,
	run: RunCommand = runCommand,
): Promise<ProjectPrView | null> {
	return (await projectBranchPr(cwd, run)).pr
}
