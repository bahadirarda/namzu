import type { ConversationView } from '../shared/protocol.js'
import type { SidebarView } from '../shared/sidebar-sections.js'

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

const UUID_V7 = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * When a conversation was started. Conversation ids are time-ordered UUIDs, so the first 48 bits
 * are the start in milliseconds; an id of another shape has no readable start and counts as 0.
 */
export function conversationCreatedTime(view: ConversationView): number {
	const match = UUID_V7.exec(view.id)
	return match ? Number.parseInt(`${match[1]}${match[2]}`, 16) : 0
}

/** The order of Recents and each project's list for a chosen sort. Pinned stay first either way. */
export function compareConversationBy(view: SidebarView) {
	if (view.sortBy === 'updated' && !view.ascending) return compareConversationOrder
	const direction = view.ascending ? 1 : -1
	return (left: ConversationView, right: ConversationView) => {
		const pinned = Number(right.pinned === true) - Number(left.pinned === true)
		if (pinned !== 0) return pinned
		let difference = 0
		if (view.sortBy === 'name') difference = compareNames(left.title, right.title)
		else if (view.sortBy === 'created')
			difference = conversationCreatedTime(left) - conversationCreatedTime(right)
		else difference = updatedTime(left) - updatedTime(right)
		if (difference !== 0) return difference * direction
		return left.id < right.id ? -direction : left.id > right.id ? direction : 0
	}
}

/** Names in the reader's own alphabet and case-blind, with numbers in order ("2" before "10"). */
export function compareNames(left: string, right: string): number {
	return left.localeCompare(right, undefined, { sensitivity: 'base', numeric: true })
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
