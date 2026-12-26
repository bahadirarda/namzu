import { createRuntimeContextMessage } from '../../types/message/index.js'
import type { Message } from '../../types/message/index.js'
import { isOperatorUserMessage } from './steering.js'

/** What the model reads between a request that was stopped before any reply and the next one. */
export const INTERRUPTED_REQUEST_MARKER = '[Request interrupted by user]'

/**
 * The provider-bound view of a conversation in which a request the person
 * stopped before it was answered says so.
 *
 * A turn stopped before the first reply leaves the person's message as the
 * last entry. The next message lands right behind it, so the model sees two
 * requests in a row and may answer the old one. The marker goes directly after
 * the unanswered message, where it happened. It is derived from the stored
 * history each time (never stored), so a resumed conversation carries the same
 * mark as the live one. An operator message that follows an assistant entry
 * never gets one, neither does the message the model is answering now, and nor
 * does one that a message written during its reply (`duringReply`) added to.
 * Only the person's own plain messages count: a goal-round source or a
 * steering note next to an unanswered message is not an interruption.
 * The messages a service's compaction kept stand without the replies that
 * followed them, so none of those before its summary is marked.
 * Returns the original array when nothing is marked.
 */
export function withInterruptedRequestsMarked(messages: Message[]): Message[] {
	let out: Message[] | undefined
	let pending = -1
	let kept = -1
	messages.forEach((message, index) => {
		if (message.role === 'system' && message.source?.compaction !== undefined) kept = index
	})
	messages.forEach((message, index) => {
		if (index <= kept || message.role === 'assistant') {
			pending = -1
		} else if (isOperatorUserMessage(message) && !message.source) {
			if (pending >= 0 && !(message.role === 'user' && message.duringReply)) {
				out ??= messages.slice(0, index)
				out.splice(
					pending + 1,
					0,
					createRuntimeContextMessage(INTERRUPTED_REQUEST_MARKER, 'step-context'),
				)
			}
			pending = out ? out.length : index
		} else if (isOperatorUserMessage(message)) {
			// A goal round or steering note is words the runtime put there, not a
			// second request that cut a first one short.
			pending = -1
		}
		out?.push(message)
	})
	return out ?? messages
}
