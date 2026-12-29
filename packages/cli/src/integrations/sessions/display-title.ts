import type { Message } from '@namzu/sdk'

import { isOperatorShellMessage } from '../../context/runtime-message.js'
import { chipPastedRanges } from '../../tui/paste-chips.js'
import { parseShellRecord } from '../../tui/shell-escape.js'

/** Preserve saved titles while replacing the old scheduled-run clock in text output. */
export function displayConversationTitle(title: string): string {
	return /^⏲ .+ · .+$/u.test(title) ? `Scheduled: ${title.slice(2)}` : title
}

/**
 * The wrapper the desktop app appends to a message for each attached file. It is
 * for the model, not for a person, so a title never carries it.
 */
const ATTACHMENT_BLOCK = /(?:^|\n\n)Attached (?:text file|image|file): ("(?:[^"\\\n]|\\.)*")/u

/**
 * The part of a message a person typed, and the first attached file's name for a
 * message that carried only attachments.
 */
export function typedTextOf(content: string): { text: string; firstFile?: string } {
	const match = ATTACHMENT_BLOCK.exec(content)
	if (!match) return { text: content }
	let firstFile: string | undefined
	try {
		const parsed: unknown = JSON.parse(match[1] ?? '')
		if (typeof parsed === 'string' && parsed) firstFile = parsed
	} catch {
		// A name that does not parse is simply not offered as a title.
	}
	return { text: content.slice(0, match.index), ...(firstFile ? { firstFile } : {}) }
}

/**
 * A message with its pasted stretches as chips, for a title. The attachment wrapper is left as it
 * is, though the app sends it as pasted material: a title leaves it out, it does not chip it.
 */
export function chipTypedPastes(
	content: string,
	pasted: Parameters<typeof chipPastedRanges>[1],
): string {
	const end = typedTextOf(content).text.length
	const typed = pasted?.flatMap((range) =>
		range.start < end ? [{ ...range, end: Math.min(range.end, end) }] : [],
	)
	return chipPastedRanges(content, typed)
}

/**
 * What a person said in a message, for naming a conversation: the words they
 * typed without the desktop's attachment wrapper, or the first attached file's
 * name when the message was only attachments. Both hosts take the words a title
 * is made from through this one function.
 */
export function ownWordsOf(content: string): string {
	const typed = typedTextOf(content)
	return (typed.text.trim() ? typed.text : (typed.firstFile ?? '')).trim()
}

/** How many of a conversation's first messages a name made on request reads. */
const NAMING_MESSAGES = 3

/**
 * The person's own words across the start of a conversation, for a name asked
 * for after the first message (`/rename` with no name). Empty when they have
 * typed nothing yet.
 */
export function ownWordsOfConversation(messages: readonly Message[]): string {
	const words: string[] = []
	for (const message of messages) {
		if (message.role !== 'user' || message.source !== undefined) continue
		const own = ownWordsOf(chipTypedPastes(message.content, message.pasted))
		if (own !== '') words.push(own)
		if (words.length === NAMING_MESSAGES) break
	}
	return words.join('\n\n')
}

/**
 * The title to show for a conversation saved with `title`: a title made from the
 * unchipped first message (saved before chips were kept out of titles) is shown
 * as the chipped one; a title a person or the model chose is left alone.
 */
export function displayTitleFor(title: string, messages: readonly Message[]): string {
	return title === titleFromMessages(messages, false) ? titleFromMessages(messages, true) : title
}

export function titleFromMessages(messages: readonly Message[], chip: boolean): string {
	const firstHuman = messages.find(
		(message) => message.role === 'user' && message.source === undefined,
	)
	const firstGoal = messages.find(
		(message) => message.role === 'user' && message.source?.type === 'goal-round',
	)
	// One that opened with a `!` command and nothing typed is named after the command.
	const ran = messages.find(isOperatorShellMessage)
	const command = ran?.role === 'user' ? parseShellRecord(ran.content)?.command : undefined
	const raw =
		firstHuman?.role === 'user'
			? chip
				? chipTypedPastes(firstHuman.content, firstHuman.pasted)
				: firstHuman.content
			: firstGoal?.role === 'user' && firstGoal.source?.type === 'goal-round'
				? firstGoal.source.objective
				: command !== undefined
					? `! ${command}`
					: 'Conversation'
	const typed = typedTextOf(raw)
	const text = (typed.text.trim() ? typed.text : (typed.firstFile ?? ''))
		.replace(/\s+/g, ' ')
		.trim()
	return text.length > 60 ? `${text.slice(0, 59)}…` : text || 'Conversation'
}
