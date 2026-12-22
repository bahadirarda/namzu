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
 * Why the message at `at` no longer heads the last exchange, so that replacing it would take newer
 * work with it; undefined when it still does. `messages` is the folded conversation and `records`
 * its log.
 *
 * - `sent`: the person wrote another message after it.
 * - `went-on`: a turn that no message of the person's opened, such as a report, ran after it.
 * - `shortened`: the conversation was shortened since, and the summary holds parts of the reply.
 */
export function blockerOfReplacement(
	messages: readonly Message[],
	records: Iterable<SessionRecord>,
	at: number,
): 'sent' | 'went-on' | 'shortened' | undefined {
	const later = messages.slice(at + 1)
	if (
		later.some(
			(message) =>
				message.role === 'user' &&
				(!message.source ||
					(message.source.type === 'runtime-context' && message.source.kind === 'steering')),
		)
	)
		return 'sent'
	const id = messages[at]?.id
	const starters = new Set<string>()
	// A message with no id of its own was copied here, so any shortening may hold it.
	let since = id === undefined ? 0 : undefined
	let shortenedAt: number | undefined
	for (const record of records) {
		if (record.type === 'turn_started') {
			if (record.userMessageId) starters.add(record.userMessageId)
		} else if (record.type === 'message') {
			if (record.messageId === id) since ??= record.seq
		} else if (
			record.type === 'compaction' &&
			record.strategy !== 'fork' &&
			record.strategy !== EDIT_COMPACTION_STRATEGY
		)
			shortenedAt = record.seq
	}
	if (later.some((message) => message.id && starters.has(message.id))) return 'went-on'
	if (shortenedAt !== undefined && shortenedAt > (since ?? 0)) return 'shortened'
	return undefined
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
	const promptOf = new Map<TurnId, string>()
	// A shortening before the edit holds earlier turns in its summary: they were not replaced.
	let shortenedAt = 0
	for (const record of records) {
		if (record.type === 'turn_started') {
			started.push({ turnId: record.turnId, seq: record.seq })
			startSeq.set(record.turnId, record.seq)
			if (record.userMessageId) promptOf.set(record.turnId, record.userMessageId)
		} else if (record.type === 'message') {
			if (record.turnId && !turnOfMessage.has(record.messageId))
				turnOfMessage.set(record.messageId, record.turnId)
		} else if (record.type === 'compaction') {
			if (record.strategy !== EDIT_COMPACTION_STRATEGY) {
				if (record.strategy !== 'fork') shortenedAt = record.seq
				continue
			}
			let kept = shortenedAt
			const keptIds = new Set<string>(record.keptMessageIds)
			for (const id of keptIds) {
				const turnId = turnOfMessage.get(id)
				// A turn is kept by its own prompt. What it recorded beside it, such as the project's
				// instructions, stays on in the conversation after the prompt was replaced.
				const prompt = turnId === undefined ? undefined : promptOf.get(turnId)
				// A reply asked again names a prompt nobody wrote down: what it kept speaks for it.
				if (prompt !== undefined && turnOfMessage.has(prompt) && !keptIds.has(prompt)) continue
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
