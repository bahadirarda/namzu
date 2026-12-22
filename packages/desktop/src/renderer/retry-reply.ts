import type { ThreadState } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'

export interface RetryableReply {
	/** The newest reply, which carries the Retry button. */
	reply: ChatMessage
	/** What the person asked, sent again as it was typed. */
	prompt: string
	/** Set when that message ran a command of the person's. */
	command?: true
}

function lastIndexOf(messages: ChatMessage[], role: ChatMessage['role'], before: number): number {
	for (let index = Math.min(before, messages.length) - 1; index >= 0; index--)
		if (messages[index]?.role === role) return index
	return -1
}

/**
 * A question that can be sent again: text only, since a file is not kept to send twice, and all of
 * it, since sending the start of a long one again would ask something else.
 */
function askedText(message: ChatMessage | undefined): string | undefined {
	if (!message || !message.text.trim() || message.attachments?.length || message.clipped)
		return undefined
	return message.text
}

/**
 * The newest reply when it can be asked again: nothing is running, and a person's text
 * question precedes it.
 */
export function retryableReply(thread: ThreadState): RetryableReply | undefined {
	if (thread.running || thread.retry || thread.retryNotice) return undefined
	const messages = thread.messages
	const replyAt = lastIndexOf(messages, 'assistant', messages.length)
	const reply = messages[replyAt]
	if (!reply || reply.phase === 'commentary' || !reply.text.trim()) return undefined
	const asked = messages[lastIndexOf(messages, 'user', replyAt)]
	const prompt = askedText(asked)
	return prompt === undefined
		? undefined
		: { reply, prompt, ...(asked?.command ? { command: true as const } : {}) }
}

/** What the person last asked, when no reply arrived because the turn failed. */
export function retryableAsk(thread: ThreadState): string | undefined {
	if (thread.running || thread.retry || thread.retryNotice || !thread.error) return undefined
	const messages = thread.messages
	return askedText(messages[lastIndexOf(messages, 'user', messages.length)])
}
