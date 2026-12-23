import { createContext } from 'react'
import type { ChatMessage } from '../shared/protocol.js'

/**
 * The heading of the message being drawn. Its actions are grouped under that name, so a row of
 * buttons reached by itself still says which message it acts on.
 */
export const TurnHeadingContext = createContext<string | undefined>(undefined)

/**
 * What a message that was sent is headed, where the person is not the only one who sends: an
 * agent's transcript holds Namzu's messages to it beside the person's.
 */
export const SentHeadingContext = createContext<string | undefined>(undefined)

/**
 * Who a sent message's heading names. What became of it comes first: files that have not arrived are
 * never said to have been sent.
 */
export function sentWho(
	message: Pick<ChatMessage, 'text' | 'unsent' | 'sending' | 'status'>,
	said?: string,
): string {
	if (message.unsent) return 'Not sent'
	if (said) return said
	if (message.text.trim()) return 'You said'
	return message.sending || message.status === 'pending' ? 'Sending files' : 'You sent files'
}

const EXCERPT = 80

/** The first words of a message, short enough to be read as a heading. */
export function headingExcerpt(text: string): string {
	const line = text
		.slice(0, EXCERPT * 4)
		// The marks a line or a word is dressed in are not words of the message.
		.replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/(\*{1,3})(?=\S)(.*?\S)\1|`+/g, '$2')
		.replace(/\s+/g, ' ')
		.trim()
	if (line.length <= EXCERPT) return line
	const cut = line.slice(0, EXCERPT)
	const space = cut.lastIndexOf(' ')
	return `${cut.slice(0, space > EXCERPT / 2 ? space : EXCERPT)}…`
}

/**
 * A heading only a screen reader meets, at the start of each message: who said it and how it
 * begins, so a conversation can be read and jumped through message by message.
 */
export function TurnHeading({ id, who, text = '' }: { id: string; who: string; text?: string }) {
	const excerpt = headingExcerpt(text)
	return (
		<h2 id={id} data-turn-heading="" className="sr-only select-none">
			{excerpt ? `${who}: ${excerpt}` : who}
		</h2>
	)
}
