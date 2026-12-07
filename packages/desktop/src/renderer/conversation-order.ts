import type { ConversationView } from '../shared/protocol.js'

function updatedTime(view: ConversationView) {
	const time = Date.parse(view.updatedAt)
	return Number.isFinite(time) ? time : 0
}

/**
 * Saved recency. Timestamps that tie keep a stable order that puts the newer conversation first:
 * ids are time-ordered, so the larger id is the later one. The older one winning a tie once made
 * "open the Pal" land on its first conversation instead of the one it had just written.
 */
export function compareConversationRecency(left: ConversationView, right: ConversationView) {
	const difference = updatedTime(right) - updatedTime(left)
	if (difference !== 0) return difference
	return left.id > right.id ? -1 : left.id < right.id ? 1 : 0
}

/** Pinned conversations lead; each side then keeps its recency order. */
export function compareConversationOrder(left: ConversationView, right: ConversationView) {
	const pinned = Number(right.pinned === true) - Number(left.pinned === true)
	return pinned !== 0 ? pinned : compareConversationRecency(left, right)
}

/** The moment a conversation was last worked in on this machine, by conversation id. */
export type LocalActivity = Readonly<Record<string, string>>

/**
 * Records that a conversation was worked in at `at`: a message sent or received, a turn starting or
 * ending. Never moves a stamp backwards, and returns the same object when nothing changed, so a
 * repeat does not render again. Streamed output does not call this; only those moments do.
 */
export function recordLocalActivity(activity: LocalActivity, id: string, at: Date): LocalActivity {
	const stamp = at.toISOString()
	const known = activity[id]
	if (known !== undefined && known >= stamp) return activity
	return { ...activity, [id]: stamp }
}

/**
 * Lifts each row's saved timestamp to the local activity stamp when that is later, so a list that
 * is refreshed from a store that has not yet written the turn cannot send the row back down.
 */
export function withLocalActivity(
	rows: readonly ConversationView[],
	activity: LocalActivity,
): ConversationView[] {
	return rows.map((row) => {
		const stamp = activity[row.id]
		return stamp !== undefined && Date.parse(stamp) > updatedTime(row)
			? { ...row, updatedAt: stamp }
			: row
	})
}
