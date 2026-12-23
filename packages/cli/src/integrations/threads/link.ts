/**
 * Finds the conversation of a saved thread whose record never kept one (a record saved before the
 * link was stored). The project chat's saved agents are matched on the title the thread was given and
 * on when it began; a match must be the only one, and anything unclear finds nothing, so a thread is
 * never shown another thread's work.
 */
export interface SavedChildLike {
	readonly sessionId: string
	readonly description: string
	readonly spawnedAt: string
}

/** Slack before the record's own start time, for clocks that were read a moment apart. */
const START_SLACK_MS = 60_000

export function linkedThreadSession(
	agents: readonly SavedChildLike[],
	thread: {
		readonly title: string
		readonly startedAt: number
		readonly updatedAt?: number
		readonly linkBy?: number
	},
): string | undefined {
	// `linkBy` is the record's time from before this Namzu changed it.
	const until = thread.linkBy ?? thread.updatedAt
	const named = agents.filter((agent) => {
		const at = Date.parse(agent.spawnedAt)
		return (
			(agent.description === thread.title ||
				agent.description.includes(`one piece of its work, "${thread.title}"`)) &&
			(!Number.isFinite(at) ||
				(at >= thread.startedAt - START_SLACK_MS &&
					// A conversation begun after the record last changed is another thread's.
					(until === undefined || at <= until + START_SLACK_MS)))
		)
	})
	return named.length === 1 ? named[0]?.sessionId : undefined
}
