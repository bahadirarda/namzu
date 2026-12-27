import type { ThreadState } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'

export interface RetryableReply {
	/** The newest reply, which carries the Retry button. */
	reply: ChatMessage
	/** What the person asked, sent again as it was typed. */
	prompt: string
	/** Set when that message ran a command of the person's. */
	command?: true
	/** What of `prompt` was pasted, so a target in it is still not read as typed. */
	pasted?: { start: number; end: number }[]
}

function lastIndexOf(messages: ChatMessage[], role: ChatMessage['role'], before: number): number {
	for (let index = Math.min(before, messages.length) - 1; index >= 0; index--)
		if (messages[index]?.role === role) return index
	return -1
}

/**
 * The pasted stretches that fall within `text`. A saved message also marks what the app attached
 * after the words, which is not sent with them again.
 */
export function pastedWithin({ text, pasted }: ChatMessage): { start: number; end: number }[] {
	return (pasted ?? []).flatMap(({ start, end }) =>
		start < text.length ? [{ start, end: Math.min(end, text.length) }] : [],
	)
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
	// A reply the app started itself (a goal's, a report) answers no message: the last one before it
	// belongs to an earlier reply.
	const turn = thread.timeline.find((entry) => entry.kind === 'message' && entry.index === replyAt)
	if (turn?.kind === 'message' && thread.turns[turn.turn]?.wake) return undefined
	const asked = messages[lastIndexOf(messages, 'user', replyAt)]
	const prompt = askedText(asked)
	if (!asked || prompt === undefined) return undefined
	const pasted = pastedWithin(asked)
	return {
		reply,
		prompt,
		...(asked.command ? { command: true as const } : {}),
		...(pasted.length ? { pasted } : {}),
	}
}

/** What the person last asked, when no reply arrived because the turn failed. */
export function retryableAsk(thread: ThreadState): string | undefined {
	if (thread.running || thread.retry || thread.retryNotice || !thread.error) return undefined
	if (thread.turns[thread.turn]?.wake) return undefined
	const messages = thread.messages
	return askedText(messages[lastIndexOf(messages, 'user', messages.length)])
}
