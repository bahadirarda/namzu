import {
	type Message,
	type ReplacedUserMessage,
	type SessionRecord,
	blockerOfReplacement,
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
	const id = messages[at]?.id
	if (
		id !== undefined &&
		!records.some((record) => record.type === 'turn_started' && record.userMessageId === id)
	)
		return 'That message was added while a reply was running, so the conversation can’t be rewound to it.'
	if (blockerOfReplacement(messages, records, at, { rewind: true }) === 'shortened')
		return 'This conversation was shortened after that message, so it can’t be rewound to it.'
	return undefined
}
