import type { ThreadState } from '../shared/projection.js'
import type { ChatMessage, ForkPrompt } from '../shared/protocol.js'

/**
 * Where a loaded message stands, for the actions that go back to it: on an earlier page, or in the
 * conversation as it was opened.
 */

/** What is loaded, oldest first: the earlier pages, then the conversation. */
export interface LoadedPart {
	thread: ThreadState
	/** Set for an earlier page: where it ends, the position it was asked from. */
	earlier?: number
}

export function loadedParts(pages: readonly ThreadState[], current: ThreadState): LoadedPart[] {
	return [
		...pages.map((thread, index) => ({
			thread,
			earlier: pages[index + 1]?.historyStart ?? current.historyStart,
		})),
		{ thread: current },
	]
}

const prompt = (message: ChatMessage) => message.role === 'user' && !message.unsent

/** How a message of the person's is named to the host. */
export function promptPosition(
	part: LoadedPart,
	messageId: string,
	userOrdinal: number,
): ForkPrompt {
	return {
		userOrdinal,
		messageId,
		...(part.earlier === undefined ? {} : { earlier: part.earlier }),
	}
}

/**
 * The first message of the person's after `reply`, which is where a branch from that reply ends.
 * `end` when none follows, undefined when `reply` is not loaded.
 */
export function promptAfter(
	parts: readonly LoadedPart[],
	reply: ChatMessage,
): { part: LoadedPart; message: ChatMessage; userOrdinal: number } | 'end' | undefined {
	const from = parts.findIndex((part) => part.thread.messages.includes(reply))
	if (from < 0) return undefined
	for (let index = from; index < parts.length; index++) {
		const part = parts[index] as LoadedPart
		const messages = part.thread.messages
		const start = index === from ? messages.indexOf(reply) + 1 : 0
		const at = messages.findIndex((message, position) => position >= start && prompt(message))
		if (at >= 0)
			return {
				part,
				message: messages[at] as ChatMessage,
				userOrdinal: messages.slice(0, at).filter(prompt).length,
			}
	}
	return 'end'
}

/**
 * The message of the person's that `reply` answers. Once it is from before a shortening, what
 * followed it may be gone from what a copy would take.
 */
export function promptBefore(
	parts: readonly LoadedPart[],
	reply: ChatMessage,
): ChatMessage | undefined {
	const messages = parts.find((part) => part.thread.messages.includes(reply))?.thread.messages
	return messages?.slice(0, messages.indexOf(reply)).filter(prompt).at(-1)
}
