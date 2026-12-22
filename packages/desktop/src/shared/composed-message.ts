/**
 * A message as the box composes it: the person's own words, then the blocks the app puts after
 * them (quotes, excerpts, named files). What reads the person's words reads only the first part.
 */
import { LIVE_HEADINGS } from './live-file-reference.js'

export const QUOTE_HEADING = 'Quoted from earlier in this conversation, as context:'

const EXCERPT = String.raw`(?:File excerpt|Diff excerpt \((old|new), ([^\n]+?)(?:, edit ([1-9]\d*))?\))\n([^\n]+):([1-9]\d*)-([1-9]\d*)\n(\u0060{3,})\n([\s\S]*?)\n\7`

/** One block, with its parts captured in the order `readReferenceDraft` takes them. */
export const REFERENCE_BLOCK = new RegExp(
	String.raw`(?:^|\n\n)(?:${EXCERPT}|(${LIVE_HEADINGS.file}|${LIVE_HEADINGS.folder})\n([^\n]+)|${QUOTE_HEADING}\n((?:>[^\n]*\n)*>[^\n]*))(?=\n\n|$)`,
	'g',
)

/** The words before the blocks that end the message; the whole of it when none does. */
export function authoredText(message: string): string {
	let start = message.length
	let previousEnd = -1
	for (const match of message.matchAll(REFERENCE_BLOCK)) {
		if (match.index !== previousEnd) start = match.index
		previousEnd = match.index + match[0].length
	}
	return previousEnd === message.length ? message.slice(0, start) : message
}

/** The `/name` a line begins with. */
export function commandHead(line: string): string | undefined {
	return /^\/\S+/.exec(line)?.[0]
}
