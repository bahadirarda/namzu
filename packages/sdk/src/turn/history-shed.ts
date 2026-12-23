import { COMPACTED_IMAGE_MARKER } from '../compaction/retained-images.js'
import { isStubbedNarration } from '../compaction/salience/working-set.js'
import { isClearedToolResult } from '../compaction/tool-result-editing.js'
import { RICH_WITHHELD_MARKER, SPILL_MARKER } from '../runtime/query/tool-output-budget.js'
import type { Message } from '../types/message/index.js'

/**
 * The one rule about the conversation's own history, in the words every place
 * that tells the model about history uses.
 */
export const ANSWER_FROM_VISIBLE_HISTORY =
	'If the answer is in your own earlier messages or tool results that are visible now, answer from them; do not search. Use the history tools only for something no longer visible (after compaction or a restart).'

/**
 * Whether the conversation as the model sees it has lost content: a compaction
 * left a summary in place of messages, or a message is marked as holding less
 * than it did (a result cleared or cut when it was stored, a narration
 * shortened, a picture taken out, earlier messages dropped). Until then
 * everything said and observed is still in view, so a pointer to the history
 * tools would only send the model to look for what it is already holding.
 */
export function historyContentShed(messages: readonly Message[]): boolean {
	return messages.some(messageShed)
}

/**
 * The mark, or for a conversation stored before there was one, what each cut
 * left in the text.
 */
function messageShed(message: Message): boolean {
	if (message.contentShed) return true
	switch (message.role) {
		case 'system':
			return message.source?.type === 'compaction-summary'
		case 'assistant':
			return !message.toolCalls && isStubbedNarration(message.content)
		case 'tool': {
			const texts =
				typeof message.content === 'string'
					? [message.content]
					: message.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
			return texts.some(
				(text) =>
					isClearedToolResult(text) ||
					text.includes(SPILL_MARKER) ||
					text.includes(RICH_WITHHELD_MARKER) ||
					text.includes(COMPACTED_IMAGE_MARKER),
			)
		}
		case 'user':
			// An attachment taken out by a compaction left its note after what was typed.
			return typeof message.content === 'string' && message.content.includes(COMPACTED_IMAGE_MARKER)
		default:
			return false
	}
}
