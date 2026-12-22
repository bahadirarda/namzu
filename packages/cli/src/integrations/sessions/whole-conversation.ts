import {
	type Message,
	type MessageId,
	type SessionId,
	type SessionRecord,
	foldSessionMessages,
} from '@namzu/sdk'

import { type ConversationReadContext, openConversationLog } from './store.js'

// Apart from the store because only the Desktop host reads a conversation this way, and the
// terminal app's start reads the store.

/**
 * The conversation as the person saw it: every message of the log, the ones a shortening took out
 * of what the model reads included. A withdrawn turn stays out and a rewritten reply stays
 * rewritten. Null when nothing was ever shortened: the model's own history is then the whole of it.
 *
 * A shortening may record a message it keeps a second time, under a new id. That copy is not a
 * second message: it is left out, and `aliases` names the new id the model's history holds for
 * the first one.
 */
export async function loadWholeConversation(
	s: ConversationReadContext,
	sessionId: SessionId,
	records: readonly SessionRecord[],
): Promise<{ messages: Message[]; aliases: ReadonlyMap<string, string> } | null> {
	const shortens = (record: SessionRecord) =>
		(record.type === 'compaction' && record.strategy !== 'fork') || record.type === 'message_edited'
	if (!records.some(shortens)) return null
	const keyOf = (message: Message) =>
		JSON.stringify([
			message.role,
			message.content,
			message.role === 'tool' ? message.toolCallId : null,
			message.role === 'assistant' ? (message.toolCalls?.map((call) => call.id) ?? null) : null,
		])
	const held: { id?: string; current?: string; key: string; shed: boolean }[] = []
	const aliases = new Map<string, string>()
	const kept: SessionRecord[] = []
	// The copies are appended right behind the shortening that made them, before anything else.
	let copying = false
	for (const record of records) {
		if (record.type === 'compaction' && record.strategy === 'fork') {
			if (Array.isArray(record.summary))
				for (const message of record.summary) held.push({ key: keyOf(message), shed: false })
		} else if (record.type === 'compaction') {
			const stay = new Set<string>([...record.keptMessageIds, ...(record.pinned ?? [])])
			for (const entry of held) entry.shed = !entry.current || !stay.has(entry.current)
			copying = true
			continue
		} else if (record.type === 'message_edited') {
			continue
		} else if (record.type === 'message_replaced') {
			// A rewrite of a copy is a rewrite of the message it copies.
			const original = held.find((entry) => entry.current === record.targetMessageId)?.id
			kept.push(original ? { ...record, targetMessageId: original as MessageId } : record)
			continue
		} else if (record.type === 'message') {
			const key = keyOf(record.content)
			const earlier = copying ? held.find((entry) => entry.shed && entry.key === key) : undefined
			if (earlier) {
				earlier.shed = false
				earlier.current = record.messageId
				if (earlier.id) aliases.set(earlier.id, record.messageId)
				continue
			}
			held.push({ id: record.messageId, current: record.messageId, key, shed: false })
		} else if (record.type !== 'compaction_measured') copying = false
		kept.push(record)
	}
	const log = openConversationLog(s, sessionId)
	const messages = await foldSessionMessages(kept, { readSpill: (ref) => log.readSpill(ref) })
	return { messages, aliases }
}
