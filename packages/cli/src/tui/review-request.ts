/**
 * What `/review` sends for each of its targets, in the terminal and in Desktop. The git reads are in
 * `workspace-review.ts`.
 */
import { reviewMergeBase } from './workspace-review.js'

/** So a place in a finding can be opened where it is shown. */
const PLACES =
	'Write each place in backticks as `path:line`, with the path from the working directory.'

/**
 * The turn `/review` sends.
 *
 * Two failures shape it, and they pull in opposite directions.
 *
 * A review that INVENTS problems is worse than no review, because someone acts
 * on it — the same reasoning `initPrompt` uses about invented conventions. So
 * the instruction asks for findings tied to a specific line and for silence
 * over speculation.
 *
 * A review that only reassures is worse than useless, because it buys
 * confidence nobody earned. So it also refuses the summary-of-the-diff answer:
 * restating what changed is not review, and it is the shape a model falls into
 * when it has nothing to say.
 *
 * The FILE LIST goes in, not the patch. The agent has tools and a shell; handing
 * it a truncated 24 kB patch would spend the context that reading the
 * interesting parts properly requires, and a review of a truncated diff is a
 * review of whatever fitted.
 */
export function reviewPrompt(stat: string, untracked: readonly string[]): string {
	const lines = [
		'Review the uncommitted work in this repository.',
		'',
		'`git diff HEAD` reports:',
		'',
		stat.length > 0 ? stat : '(no tracked file changed)',
	]
	if (untracked.length > 0) {
		lines.push('', 'Untracked, which no diff shows:', ...untracked.map((p) => `  ${p}`))
	}
	lines.push(
		'',
		'Read what you need — the diff, the files around it, the tests. Then report:',
		'',
		'- Correctness problems, each tied to a file and line, with the input or',
		'  state that produces the wrong behaviour. If you cannot name one, do not',
		'  raise the finding.',
		'- Anything the change claims in a comment or a message that the code does',
		'  not do.',
		'- Tests that would pass whether or not the change is correct.',
		'',
		'Do not summarise the diff back to me — I can read it, and a summary is what',
		'a review turns into when it has nothing to say. If the work looks right,',
		'say so in one line and stop. Say plainly what you did not examine.',
		PLACES,
	)
	return lines.join('\n')
}

/** Review a branch comparison already resolved by the host to an immutable commit. */
export function baseBranchReviewPrompt(mergeBaseSha: string): string {
	return reviewTargetPrompt([
		'Review the changes between the current working tree and its selected base branch.',
		`The host resolved the merge base to ${mergeBaseSha}.`,
		`Use \`git diff ${mergeBaseSha}\` as the comparison boundary.`,
	])
}

/** Review one immutable commit without asking the model to resolve a mutable ref. */
export function commitReviewPrompt(sha: string): string {
	return reviewTargetPrompt([
		`Review the code changes introduced by commit ${sha}.`,
		`Use \`git show --stat --oneline ${sha}\` and \`git diff ${sha}^ ${sha}\` as the boundary.`,
	])
}

function reviewTargetPrompt(target: readonly string[]): string {
	return [
		...target,
		'',
		'Read the changed files and surrounding code, then report prioritized, actionable findings.',
		'Every finding must name the file, line and concrete state that produces the wrong behavior.',
		'Do not summarize the change back to me. If there are no findings, say so in one line.',
		'Say plainly what you did not examine.',
		PLACES,
	].join('\n')
}

/** What `/review` can be pointed at, in the terminal and in Desktop. */
export type ReviewTarget =
	| { readonly kind: 'uncommitted' }
	| { readonly kind: 'branch'; readonly branch: string }
	| { readonly kind: 'commit'; readonly sha: string }

export type ReviewRequest =
	| {
			readonly prompt: string
			/** What the reviewed files are compared against where their lines are shown. */
			readonly comparison?:
				| { readonly kind: 'uncommitted' }
				| { readonly kind: 'branch'; readonly ref: string }
				| { readonly kind: 'commit'; readonly sha: string }
	  }
	| { readonly reason: string }

/** The reason when the working tree holds nothing to review. */
export const NOTHING_TO_REVIEW = 'Nothing to review — the working tree is clean.'

/** The turn a review of `target` sends, or why there is nothing to send. */
export async function reviewRequest(cwd: string, target: ReviewTarget): Promise<ReviewRequest> {
	if (target.kind === 'branch') {
		// A name that begins with "-" would be read as an option.
		const mergeBase = target.branch.startsWith('-')
			? null
			: await reviewMergeBase(cwd, target.branch)
		return mergeBase
			? {
					prompt: baseBranchReviewPrompt(mergeBase),
					comparison: { kind: 'branch', ref: target.branch },
				}
			: { reason: `Could not resolve a merge base for ${target.branch}.` }
	}
	if (target.kind === 'commit') {
		if (!/^[0-9a-f]{40,64}$/u.test(target.sha)) return { reason: 'That is not a commit.' }
		// A comparison on a commit is what that commit changed, a first commit's too.
		return {
			prompt: commitReviewPrompt(target.sha),
			comparison: { kind: 'commit', sha: target.sha },
		}
	}
	// The names only: the reviewer reads what it needs itself.
	const { fileHeading, workspaceDiff } = await import('./workspace-diff.js')
	const set = await workspaceDiff(cwd, { bodies: false })
	if (set.kind === 'unavailable') return { reason: `Cannot review here. ${set.reason}` }
	if (set.files.length === 0)
		return {
			reason:
				set.problems.length > 0
					? `Cannot review here. ${set.problems.join(' ')}`
					: NOTHING_TO_REVIEW,
		}
	return {
		prompt: reviewPrompt(
			[...set.problems, ...set.files.filter((f) => !f.untracked).map(fileHeading)].join('\n'),
			set.files.filter((f) => f.untracked).map((f) => f.path),
		),
		comparison: { kind: 'uncommitted' },
	}
}
