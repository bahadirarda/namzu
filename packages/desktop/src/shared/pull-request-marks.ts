/** How the pull request a conversation is linked to stands, for its sidebar row. */
export const PULL_REQUEST_STATES = [
	'open',
	'draft',
	'approved',
	'changes-requested',
	'conflicts',
	'merged',
	'closed',
] as const

export type PullRequestState = (typeof PULL_REQUEST_STATES)[number]

export interface PullRequestMark {
	number: number
	state: PullRequestState
	/** A check of an open request failed. */
	checksFailed?: true
}

/** By conversation id. A conversation without an entry shows nothing. */
export type PullRequestMarks = Readonly<Record<string, PullRequestMark>>

const STATE_LABELS: Record<PullRequestState, string> = {
	open: 'Open',
	draft: 'Draft',
	approved: 'Approved',
	'changes-requested': 'Changes requested',
	conflicts: 'Merge conflicts',
	merged: 'Merged',
	closed: 'Closed',
}

/** What the row's glyph says, on hover and to a screen reader. */
export function pullRequestMarkLabel(mark: PullRequestMark): string {
	return `Pull request #${mark.number} · ${STATE_LABELS[mark.state]}${mark.checksFailed ? ' · Checks failed' : ''}`
}

/** Sent by the engine once a conversation's log links a pull request: `{ sessionId, url }`. */
export const PULL_REQUEST_LINK_NOTIFICATION = 'namzu/conversations/pull-request'

/** What the engine's `namzu/pull-requests/status` answers. */
export interface PullRequestAnswer {
	results: { url: string; state: PullRequestState; checksFailed?: true }[]
	/** Requests of a host with no sign-in. */
	signedOut?: string[]
	unavailable?: true
}

export function readPullRequestAnswer(value: unknown): PullRequestAnswer | undefined {
	const answer = value as { results?: unknown; signedOut?: unknown; unavailable?: unknown } | null
	if (!answer || !Array.isArray(answer.results)) return undefined
	return {
		results: answer.results.flatMap((item) => {
			const { url, state, checksFailed } = (item ?? {}) as Record<string, unknown>
			return typeof url === 'string' && PULL_REQUEST_STATES.includes(state as PullRequestState)
				? [
						{
							url,
							state: state as PullRequestState,
							...(checksFailed === true ? { checksFailed: true as const } : {}),
						},
					]
				: []
		}),
		...(Array.isArray(answer.signedOut)
			? { signedOut: answer.signedOut.filter((url): url is string => typeof url === 'string') }
			: {}),
		...(answer.unavailable === true ? { unavailable: true as const } : {}),
	}
}
