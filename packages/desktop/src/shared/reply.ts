import type { ChatMessage } from './protocol.js'

/**
 * The words a reply's copy and read-aloud controls act on: an answer written in several final parts
 * is all of them, in order, though each is drawn as a row of its own.
 */
export function replyTextOf(messages: readonly ChatMessage[], message: ChatMessage): string {
	if (message.phase !== 'final_answer' || !message.messageId) return message.text
	return messages
		.filter(
			(part) =>
				part.role === 'assistant' &&
				part.messageId === message.messageId &&
				part.phase === 'final_answer' &&
				part.text,
		)
		.map((part) => part.text)
		.join('\n\n')
}

/** The last completed final answer, which is the text the reply copy control would copy. */
export function lastReplyText(messages: readonly ChatMessage[]): string | undefined {
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index]
		if (!message || message.role !== 'assistant' || message.status === 'pending') continue
		if (message.phase === 'commentary' || !message.text) continue
		return replyTextOf(messages, message)
	}
	return undefined
}
