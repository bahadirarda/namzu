/**
 * What the Namzu host answers when a review is asked for, read before anything trusts it. The
 * desktop half of `reviewRequest` in `packages/cli/src/tui/review-request.ts`.
 */

export const REVIEW_METHOD = 'namzu/project/review'

export type ReviewTargetView =
	| { kind: 'uncommitted' }
	| { kind: 'branch'; branch: string }
	| { kind: 'commit'; sha: string }

/** What the reviewed files are compared against where their lines are shown. */
export type ReviewComparisonView =
	| { kind: 'uncommitted' }
	| { kind: 'branch'; ref: string }
	| { kind: 'commit'; sha: string }

export type ReviewReplyView =
	| { prompt: string; comparison?: ReviewComparisonView }
	| { reason: string }

const text = (value: unknown, maximum: number): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= maximum

export function readReviewTarget(value: unknown): ReviewTargetView | null {
	const target = value as Record<string, unknown> | null | undefined
	if (target?.kind === 'uncommitted') return { kind: 'uncommitted' }
	if (target?.kind === 'branch' && text(target.branch, 255))
		return { kind: 'branch', branch: target.branch }
	if (target?.kind === 'commit' && text(target.sha, 64)) return { kind: 'commit', sha: target.sha }
	return null
}

export function readReviewComparison(value: unknown): ReviewComparisonView | undefined {
	const base = value as Record<string, unknown> | null | undefined
	if (base?.kind === 'uncommitted') return { kind: 'uncommitted' }
	if (base?.kind === 'branch' && text(base.ref, 255)) return { kind: 'branch', ref: base.ref }
	if (base?.kind === 'commit' && text(base.sha, 64)) return { kind: 'commit', sha: base.sha }
	return undefined
}

export function readReviewReply(value: unknown): ReviewReplyView | null {
	const reply = value as Record<string, unknown> | null | undefined
	if (text(reply?.reason, 2_000)) return { reason: reply.reason }
	// The same limit as any message: a list of changed files can pass it.
	if (typeof reply?.prompt !== 'string' || !reply.prompt) return null
	if (reply.prompt.length > 50_000)
		return {
			reason:
				'There are too many changed files to list in one message. Commit some of them first, or ask for a review of one folder with /review followed by your instructions.',
		}
	const comparison = readReviewComparison(reply.comparison)
	return { prompt: reply.prompt, ...(comparison ? { comparison } : {}) }
}
