import {
	EDIT_COMPACTION_STRATEGY,
	type Message,
	type MessageId,
	type SessionId,
	type SessionRecord,
	foldSessionMessages,
	followRewinds,
	recordsLeftByRewinds,
} from '@namzu/sdk'

import { type ConversationReadContext, openConversationLog } from './store.js'

// Apart from the store because only the Desktop host reads a conversation this way, and the
// terminal app's start reads the store.

/**
 * The conversation as the person saw it: every message of the log, the ones a shortening took out
 * of what the model reads included. A withdrawn turn stays out, so does an exchange the person
 * replaced by editing their last message, and a rewritten reply stays rewritten. Null when nothing
 * was ever shortened: the model's own history is then the whole of it.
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
		(record.type === 'compaction' &&
			record.strategy !== 'fork' &&
			record.strategy !== EDIT_COMPACTION_STRATEGY) ||
		record.type === 'message_edited'
	// A shortening on a branch an undo or redo left says nothing of this conversation.
	const left = recordsLeftByRewinds(records)
	if (!records.some((record) => !left.has(record.seq) && shortens(record))) return null
	const log = openConversationLog(s, sessionId)
	// What is left out of a copy is counted message by message.
	const inline = await withSpilledCopies(s, sessionId, records)
	const keyOf = (message: Message) =>
		JSON.stringify([
			message.role,
			message.content,
			message.role === 'tool' ? message.toolCallId : null,
			message.role === 'assistant' ? (message.toolCalls?.map((call) => call.id) ?? null) : null,
		])
	const held: {
		id?: string
		current?: string
		key: string
		/** Its place in the copy a fork opened with. */
		at?: number
		shed: boolean
		replaced?: true
	}[] = []
	const aliases = new Map<string, string>()
	const kept: SessionRecord[] = []
	/** Messages of an exchange an edit replaced: their records leave the view. */
	const replaced = new Set<string>()
	// The copies are appended right behind the shortening that made them, before anything else.
	let copying = false
	// What was shown before each rewind, so that an undo of it shows the same again.
	const rewound = followRewinds<{
		held: typeof held
		replaced: ReadonlySet<string>
		aliases: ReadonlyMap<string, string>
	}>()
	/** Every message record so far, so that an undo can take out what was said since. */
	const said: { seq: number; id: string }[] = []
	for (const record of inline) {
		const returned = rewound(record, () => ({
			held: held.map((entry) => ({ ...entry })),
			replaced: new Set(replaced),
			aliases: new Map(aliases),
		}))
		if (returned) {
			held.splice(0, held.length, ...returned.restores.held.map((entry) => ({ ...entry })))
			replaced.clear()
			for (const id of returned.restores.replaced) replaced.add(id)
			for (const message of said) if (message.seq > returned.seq) replaced.add(message.id)
			// A copy made on the branch left behind stands for nothing on this one.
			aliases.clear()
			for (const [id, copy] of returned.restores.aliases) aliases.set(id, copy)
			copying = false
			continue
		}
		if (record.type === 'message') said.push({ seq: record.seq, id: record.messageId })
		if (record.type === 'conversation_rewind') continue
		if (record.type === 'compaction' && record.strategy === 'fork') {
			if (Array.isArray(record.summary))
				for (const [at, message] of record.summary.entries())
					held.push({ key: keyOf(message), at, shed: false })
		} else if (record.type === 'compaction' && record.strategy === EDIT_COMPACTION_STRATEGY) {
			// Not a shortening: what the model held and no longer does is gone for the person too.
			// What an earlier shortening took out stays. The new message is not a copy of the old.
			const stay = new Set<string>([...record.keptMessageIds, ...(record.pinned ?? [])])
			const byValue = Array.isArray(record.summary) ? record.summary.map(keyOf) : []
			for (const entry of held) {
				if (entry.shed || entry.replaced) continue
				if (entry.current) {
					if (stay.has(entry.current)) continue
					replaced.add(entry.current)
					if (entry.id) replaced.add(entry.id)
				} else if (byValue.includes(entry.key)) {
					byValue.splice(byValue.indexOf(entry.key), 1)
					continue
				}
				entry.replaced = true
			}
			copying = false
			continue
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
			const earlier = copying
				? held.find((entry) => entry.shed && !entry.replaced && entry.key === key)
				: undefined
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
	// A message copied from another conversation has no id: it is taken out of that opening summary.
	const copied = new Set(
		held.filter((entry) => entry.replaced && !entry.current).map((entry) => entry.at),
	)
	const shown = kept.flatMap<SessionRecord>((record) => {
		if (record.type === 'message') return replaced.has(record.messageId) ? [] : [record]
		if (
			record.type !== 'compaction' ||
			record.strategy !== 'fork' ||
			!Array.isArray(record.summary) ||
			copied.size === 0
		)
			return [record]
		// By place, so that words said twice leave from where they were said.
		return [{ ...record, summary: record.summary.filter((_, at) => !copied.has(at)) }]
	})
	const messages = await foldSessionMessages(shown, { readSpill: (ref) => log.readSpill(ref) })
	return { messages, aliases }
}

/** The records with every large copy, kept apart from its record, read back into it. */
export async function withSpilledCopies(
	s: Parameters<typeof openConversationLog>[0],
	sessionId: SessionId,
	records: readonly SessionRecord[],
): Promise<readonly SessionRecord[]> {
	const log = openConversationLog(s, sessionId)
	return Promise.all(
		records.map(async (record) =>
			record.type === 'compaction' &&
			(record.strategy === 'fork' || record.strategy === EDIT_COMPACTION_STRATEGY) &&
			!Array.isArray(record.summary)
				? { ...record, summary: JSON.parse(await log.readSpill(record.summary)) as Message[] }
				: record,
		),
	)
}
