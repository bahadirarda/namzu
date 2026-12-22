import {
	EDIT_COMPACTION_STRATEGY,
	type Message,
	type ReplacedUserMessage,
	type SessionRecord,
	indexOfReplacedMessage,
} from '@namzu/sdk'

/** Words the person typed: their prompts, and what they added while a reply ran. */
function fromPerson(message: Message): boolean {
	return (
		message.role === 'user' &&
		(!message.source ||
			(message.source.type === 'runtime-context' && message.source.kind === 'steering'))
	)
}

/**
 * The conversation a turn starts from when it replaces the last message the
 * person sent, or an error that says why that message cannot be replaced. It
 * reads the log as it is now, not the history a connection cached.
 */
export function historyBeforeReplaced(
	messages: readonly Message[],
	records: readonly SessionRecord[],
	replaced: ReplacedUserMessage,
): Message[] {
	const at = indexOfReplacedMessage(messages, replaced)
	if (at < 0) throw new Error('The message to replace has changed. Open the conversation again.')
	if (messages.slice(at + 1).some(fromPerson))
		throw new Error('Only the last message you sent can be replaced.')
	// A report or another turn Namzu started by itself is work of its own, not part of the reply.
	const starters = new Set(
		records.flatMap((record) =>
			record.type === 'turn_started' && record.userMessageId ? [record.userMessageId] : [],
		),
	)
	if (messages.slice(at + 1).some((message) => message.id && starters.has(message.id)))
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
	// A shortening since then holds parts of the reply in its summary, which would stay. A message
	// with no id of its own was copied here, so any shortening may hold it.
	const since =
		id === undefined
			? 0
			: (records.find((record) => record.type === 'message' && record.messageId === id)?.seq ?? 0)
	if (
		records.some(
			(record) =>
				record.type === 'compaction' &&
				record.strategy !== 'fork' &&
				record.strategy !== EDIT_COMPACTION_STRATEGY &&
				record.seq > since,
		)
	)
		throw new Error(
			'This conversation was shortened after that message, so it can’t be replaced. Cancel the edit to send this as a new message.',
		)
	return messages.slice(0, at)
}
