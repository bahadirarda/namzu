/**
 * What a person turned on for one conversation's pull request, as the window reads and sets it. Both
 * are off until they turn them on.
 */

export interface PrWatchView {
	/** New failed checks, conflicts and review comments go to the conversation to be fixed. */
	autoFix: boolean
	/** The conversation is archived once its pull request is merged or closed. */
	autoArchive: boolean
	/** The person pressed Stop: nothing is sent until their next message. */
	paused: boolean
}

export interface PrWatchChange {
	/** The project or worktree the pull request's branch is checked out in. */
	projectId: string
	number: number
	/** The pull request's address as shown when the switch was pressed. */
	url?: string
	autoFix?: boolean
	autoArchive?: boolean
}

export const PR_WATCH_OFF: PrWatchView = { autoFix: false, autoArchive: false, paused: false }

export function readPrWatchChange(value: unknown): PrWatchChange | null {
	const raw = value as Record<string, unknown> | null
	if (!raw || typeof raw !== 'object') return null
	const { projectId, number, url, autoFix, autoArchive } = raw
	if (typeof projectId !== 'string' || !projectId || projectId.length > 512) return null
	if (!Number.isSafeInteger(number) || (number as number) <= 0) return null
	if (autoFix !== undefined && typeof autoFix !== 'boolean') return null
	if (autoArchive !== undefined && typeof autoArchive !== 'boolean') return null
	return {
		projectId,
		number: number as number,
		...(typeof url === 'string' && url && url.length <= 2_048 ? { url } : {}),
		...(autoFix === undefined ? {} : { autoFix }),
		...(autoArchive === undefined ? {} : { autoArchive }),
	}
}
