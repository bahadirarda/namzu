import { randomUUID } from 'node:crypto'

import type { MessageId, TurnId } from '../../types/ids/index.js'
import type { Message } from '../../types/message/index.js'
import type { ConversationRewindRecord, SessionRecord } from '../../types/session/records.js'
import type { SessionRecordDraft } from './core.js'
import { type FoldSessionMessagesOptions, type RewindMark, foldSessionMessages } from './fold.js'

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
	/**
	 * The person is going back to before this message, which need not be the last one. The turn
	 * records it as a rewind, so that what it takes out can be brought back.
	 */
	readonly rewind?: boolean
}

/**
 * The two records that undo or redo a rewind, to be appended in this order with no turn active.
 * `records` is the whole log and `mark` one of `readRewindMarks(records)`.
 *
 * The `compaction` carries the returning messages by value, so a release that
 * does not know `conversation_rewind` reads the same conversation. One that does
 * returns to what it held itself.
 */
export async function rewindSwitchDrafts(
	records: readonly SessionRecord[],
	mark: Pick<RewindMark, 'rewindId' | 'restoresSeq'>,
	options: Pick<FoldSessionMessagesOptions, 'readSpill'> = {},
): Promise<readonly [SessionRecordDraft, SessionRecordDraft]> {
	const messages = await foldSessionMessages(records, {
		...options,
		throughSeq: mark.restoresSeq - 1,
	})
	// The returning messages a release that does not follow rewinds no longer holds. Naming them
	// keeps its record readers from taking their turns for edited away.
	const held = new Set((await foldSessionMessages(records, options)).map((message) => message.id))
	const returning = messages.flatMap((message) =>
		message.id && !held.has(message.id) ? [message.id as MessageId] : [],
	)
	const compactionId = randomUUID()
	return [
		{
			type: 'conversation_rewind',
			ignorable: true,
			compactionId,
			rewindId: mark.rewindId,
			restoresSeq: mark.restoresSeq,
		},
		{
			type: 'compaction',
			compactionId,
			strategy: EDIT_COMPACTION_STRATEGY,
			trigger: 'manual',
			replacesSeqRange: [1, records.at(-1)?.seq ?? 1],
			summary: messages.map(({ id: _id, ...message }) => message as Message),
			keptMessageIds: returning,
			tokensBefore: 0,
			tokensAfter: 0,
		},
	]
}

/**
 * For a walk over records that must follow the conversation back, one record at
 * a time and in order. `state` is read at the `compaction` of a rewind, undo or
 * redo and kept under its seq; a later undo or redo that names it is answered
 * with what was kept, and with that seq.
 */
export function followRewinds<State>(): (
	record: SessionRecord,
	state: () => State,
) => { readonly restores: State; readonly seq: number } | undefined {
	const before = new Map<number, State>()
	let rewind: ConversationRewindRecord | undefined
	return (record, state) => {
		if (record.type === 'conversation_rewind') rewind = record
		if (record.type !== 'compaction') return undefined
		const found = rewind?.compactionId === record.compactionId ? rewind : undefined
		rewind = undefined
		if (!found) return undefined
		before.set(record.seq, state())
		const seq = found.restoresSeq
		return seq !== undefined && before.has(seq)
			? { restores: before.get(seq) as State, seq }
			: undefined
	}
}

/**
 * The seqs of the records an undo or redo of a rewind left behind: what was
 * written on a branch the conversation is not on. A reader that works from
 * records leaves them out, along with the turns of {@link turnsReplacedByEdits}.
 */
export function recordsLeftByRewinds(records: Iterable<SessionRecord>): ReadonlySet<number> {
	let left = new Set<number>()
	const seen: number[] = []
	const rewound = followRewinds<ReadonlySet<number>>()
	for (const record of records) {
		const returned = rewound(record, () => new Set(left))
		if (returned) {
			left = new Set(returned.restores)
			for (const seq of seen) if (seq > returned.seq) left.add(seq)
		}
		seen.push(record.seq)
	}
	return left
}

/**
 * For a walk over records, one at a time and in order: how many of the messages a fork copied, its
 * opening summary, are still in the conversation after each. A rewind to one of them takes the rest
 * out. `undefined` for a conversation that is no copy, or whose copy was not written inline.
 */
export function followCopiedHistory(): (record: SessionRecord) => number | undefined {
	let standing: number | undefined
	// A shortening holds the copy inside its summary: an edit after it takes nothing out of it.
	let shortened = false
	const rewound = followRewinds<{ standing: number | undefined; shortened: boolean }>()
	return (record) => {
		const returned = rewound(record, () => ({ standing, shortened }))
		if (returned) ({ standing, shortened } = returned.restores)
		else if (record.type === 'compaction') {
			const inline = Array.isArray(record.summary) ? record.summary.length : undefined
			if (record.strategy === 'fork') standing = inline
			else if (record.strategy !== EDIT_COMPACTION_STRATEGY) shortened = true
			else if (!shortened && standing !== undefined && inline !== undefined)
				standing = Math.min(standing, inline)
		}
		return standing
	}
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
 *
 * A rewind takes newer work out on purpose, and what it takes can be brought back, so only
 * `shortened` stands in its way.
 */
export function blockerOfReplacement(
	messages: readonly Message[],
	records: Iterable<SessionRecord>,
	at: number,
	options: { readonly rewind?: boolean } = {},
): 'sent' | 'went-on' | 'shortened' | undefined {
	const later = options.rewind ? [] : messages.slice(at + 1)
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
	// A shortening made on messages that were then rewound away says nothing of these.
	const rewound = followRewinds<number | undefined>()
	for (const record of records) {
		const returned = rewound(record, () => shortenedAt)
		if (returned) shortenedAt = returned.restores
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

function turnsOffTheConversation(records: Iterable<SessionRecord>): {
	replaced: ReadonlySet<TurnId>
	/** Those of `replaced` that a rewind took out. */
	rewoundAway: ReadonlySet<TurnId>
} {
	const replaced = new Set<TurnId>()
	const started: { turnId: TurnId; seq: number }[] = []
	const startSeq = new Map<TurnId, number>()
	const turnOfMessage = new Map<string, TurnId>()
	const promptOf = new Map<TurnId, string>()
	// A shortening before the edit holds earlier turns in its summary: they were not replaced.
	let shortenedAt = 0
	const rewoundAway = new Set<TurnId>()
	let rewinding: string | undefined
	const rewound = followRewinds<{
		shortenedAt: number
		replaced: ReadonlySet<TurnId>
		rewoundAway: ReadonlySet<TurnId>
	}>()
	for (const record of records) {
		if (record.type === 'conversation_rewind') rewinding = record.compactionId
		// The turn a rewind was sent with is what an undo of it takes out.
		const sent = (turns: ReadonlySet<TurnId>) =>
			new Set(record.type === 'compaction' && record.turnId ? [...turns, record.turnId] : turns)
		const returned = rewound(record, () => ({
			shortenedAt,
			replaced: sent(replaced),
			rewoundAway: sent(rewoundAway),
		}))
		if (returned) {
			shortenedAt = returned.restores.shortenedAt
			replaced.clear()
			rewoundAway.clear()
			for (const turnId of returned.restores.replaced) replaced.add(turnId)
			for (const turnId of returned.restores.rewoundAway) rewoundAway.add(turnId)
			for (const turn of started)
				if (turn.seq > returned.seq) {
					replaced.add(turn.turnId)
					rewoundAway.add(turn.turnId)
				}
			continue
		}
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
				if (turn.seq > kept && turn.turnId !== record.turnId) {
					replaced.add(turn.turnId)
					if (rewinding === record.compactionId) rewoundAway.add(turn.turnId)
				}
		}
	}
	return { replaced, rewoundAway }
}

/**
 * The turns whose work an edit replaced: those that began after the last
 * message the edit kept. Their records are still in the log, and a reader that
 * works from records rather than from the fold leaves them out with this.
 */
export function turnsReplacedByEdits(records: Iterable<SessionRecord>): ReadonlySet<TurnId> {
	return turnsOffTheConversation(records).replaced
}

/**
 * Of those, the turns a rewind took out. Their files stay as they left them unless an earlier prompt
 * is restored, so they stand at no prompt of the conversation.
 */
export function turnsLeftByRewinds(records: Iterable<SessionRecord>): ReadonlySet<TurnId> {
	return turnsOffTheConversation(records).rewoundAway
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
