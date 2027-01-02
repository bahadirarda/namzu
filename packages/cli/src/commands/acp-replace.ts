import {
	EDIT_COMPACTION_STRATEGY,
	type Message,
	type ReplacedUserMessage,
	type SessionRecord,
	blockerOfReplacement,
	followRewinds,
	indexOfReplacedMessage,
} from '@namzu/sdk'

/**
 * The conversation a turn starts from when it replaces a message the person
 * sent, the last one unless the person is rewinding, or an error that says why
 * that message cannot be replaced. It reads the log as it is now, not the
 * history a connection cached.
 */
export function historyBeforeReplaced(
	messages: readonly Message[],
	records: readonly SessionRecord[],
	replaced: ReplacedUserMessage,
): Message[] {
	const at = indexOfReplacedMessage(messages, replaced)
	if (at < 0) throw new Error('The message to replace has changed. Open the conversation again.')
	const rewind = replaced.rewind === true
	if (rewind) {
		const refusal = rewindRefusal(messages, records, at)
		if (refusal) throw new Error(refusal)
		return messages.slice(0, at)
	}
	const blocker = blockerOfReplacement(messages, records, at, { rewind })
	if (blocker === 'sent') throw new Error('Only the last message you sent can be replaced.')
	// A report or another turn Namzu started by itself is work of its own, not part of the reply.
	if (blocker === 'went-on')
		throw new Error(
			'Namzu went on by itself after that reply, so it can’t be replaced. Cancel the edit to send this as a new message.',
		)
	const id = messages[at]?.id
	if (
		id !== undefined &&
		!records.some((record) => record.type === 'turn_started' && record.userMessageId === id)
	)
		throw new Error(
			'That message was added while a reply was running, so it can’t be replaced. Cancel the edit to send this as a new message.',
		)
	if (blocker === 'shortened')
		throw new Error(
			'This conversation was shortened after that message, so it can’t be replaced. Cancel the edit to send this as a new message.',
		)
	return messages.slice(0, at)
}

/** Why the conversation can't be rewound to before `messages[at]`; undefined when it can. */
export function rewindRefusal(
	messages: readonly Message[],
	records: readonly SessionRecord[],
	at: number,
): string | undefined {
	return rewindRefusals(messages, records)(at)
}

/** The same for any of these messages: the log, which may be long, is walked once for all of them. */
export function rewindRefusals(
	messages: readonly Message[],
	records: readonly SessionRecord[],
): (at: number) => string | undefined {
	const starters = new Set<string>()
	const saidAt = new Map<string, number>()
	let shortenedAt: number | undefined
	// A shortening made on messages that were then rewound away says nothing of these.
	const rewound = followRewinds<number | undefined>()
	for (const record of records) {
		const returned = rewound(record, () => shortenedAt)
		if (returned) shortenedAt = returned.restores
		if (record.type === 'turn_started') {
			if (record.userMessageId) starters.add(record.userMessageId)
		} else if (record.type === 'message') {
			if (!saidAt.has(record.messageId)) saidAt.set(record.messageId, record.seq)
		} else if (
			record.type === 'compaction' &&
			record.strategy !== 'fork' &&
			record.strategy !== EDIT_COMPACTION_STRATEGY
		)
			shortenedAt = record.seq
	}
	return (at) => {
		const id = messages[at]?.id
		if (id !== undefined && !starters.has(id))
			return 'That message was added while a reply was running, so the conversation can’t be rewound to it.'
		// A message with no id of its own was copied here, so any shortening may hold it.
		const since = id === undefined ? 0 : (saidAt.get(id) ?? 0)
		if (shortenedAt !== undefined && shortenedAt > since)
			return 'This conversation was shortened after that message, so it can’t be rewound to it.'
		return undefined
	}
}
