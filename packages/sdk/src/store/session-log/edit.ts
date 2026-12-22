import type { MessageId, TurnId } from '../../types/ids/index.js'
import type { Message } from '../../types/message/index.js'
import type { SessionRecord } from '../../types/session/records.js'

/**
 * Replacing the last message a person sent.
 *
 * The turn that carries the new message writes a `compaction` record with this
 * strategy, right after its `turn_started`: everything from the replaced
 * message on leaves the folded conversation, and every record stays in the
 * log. A `compaction` record is used because every reader of a session log
 * already folds one, so an earlier release opens the log and shows the same
 * conversation. It shortens nothing for context, so it carries no token sizes.
 */
export const EDIT_COMPACTION_STRATEGY = 'edit'

/** The user message a new turn replaces, named so that a changed history is refused. */
export interface ReplacedUserMessage {
	/** Zero-based among the user messages of the folded conversation. */
	readonly ordinal: number
	/** Its id, when it has one; a message copied from another conversation has none. */
	readonly messageId?: MessageId
	/** Its text, compared when there is no id. */
	readonly content: string
}

/** Where the named user message stands in `messages`, or -1 when it is not there. */
export function indexOfReplacedMessage(
	messages: readonly Message[],
	replaced: ReplacedUserMessage,
): number {
	let seen = -1
	const index = messages.findIndex((message) => {
		if (message.role !== 'user') return false
		seen += 1
		return seen === replaced.ordinal
	})
	const found = messages[index]
	if (!found) return -1
	if (replaced.messageId !== undefined) return found.id === replaced.messageId ? index : -1
	return found.content === replaced.content ? index : -1
}

/**
 * The turns whose work an edit replaced: those that began after the last
 * message the edit kept. Their records are still in the log, and a reader that
 * works from records rather than from the fold leaves them out with this.
 */
export function turnsReplacedByEdits(records: Iterable<SessionRecord>): ReadonlySet<TurnId> {
	const replaced = new Set<TurnId>()
	const started: { turnId: TurnId; seq: number }[] = []
	const startSeq = new Map<TurnId, number>()
	const turnOfMessage = new Map<string, TurnId>()
	// A shortening before the edit holds earlier turns in its summary: they were not replaced.
	let shortenedAt = 0
	for (const record of records) {
		if (record.type === 'turn_started') {
			started.push({ turnId: record.turnId, seq: record.seq })
			startSeq.set(record.turnId, record.seq)
		} else if (record.type === 'message') {
			if (record.turnId && !turnOfMessage.has(record.messageId))
				turnOfMessage.set(record.messageId, record.turnId)
		} else if (record.type === 'compaction') {
			if (record.strategy !== EDIT_COMPACTION_STRATEGY) {
				if (record.strategy !== 'fork') shortenedAt = record.seq
				continue
			}
			let kept = shortenedAt
			for (const id of record.keptMessageIds) {
				const turnId = turnOfMessage.get(id)
				const seq = turnId === undefined ? undefined : startSeq.get(turnId)
				if (seq !== undefined && seq > kept) kept = seq
			}
			for (const turn of started)
				if (turn.seq > kept && turn.turnId !== record.turnId) replaced.add(turn.turnId)
		}
	}
	return replaced
}

/** The ids a replacing record keeps and the messages it carries by value. */
export function replacingPrefix(entries: readonly { message: Message; messageId?: MessageId }[]): {
	readonly summary: Message[]
	readonly keptMessageIds: MessageId[]
} {
	return {
		summary: entries.flatMap((entry) => (entry.messageId ? [] : [entry.message])),
		keptMessageIds: entries.flatMap((entry) => (entry.messageId ? [entry.messageId] : [])),
	}
}
