/**
 * The line breaks that make `after` a paragraph of its own behind `before`: none where either is
 * empty, the two already stand a blank line apart, the sentence plainly runs on (space at the seam,
 * no line break in it and no closing punctuation before it) or the seam is inside code. `after`
 * begins visibly.
 */
function textSeam(before: string, after: string): string {
	const head = before.trimEnd()
	if (!head || !after || insideCode(before)) return ''
	const gap = before.slice(head.length)
	if (gap && !gap.includes('\n') && !/[.!?:]$/.test(head)) return ''
	return '\n'.repeat(Math.max(0, 2 - (gap.split('\n').length - 1)))
}

/** Whether Markdown ends inside a fenced block or a code span that is still open. */
function insideCode(text: string): boolean {
	let fence: string | undefined
	let paragraph = ''
	for (const line of text.split('\n')) {
		const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
		if (fence) {
			if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined
		} else if (marker) {
			fence = marker
			paragraph = ''
		} else paragraph = line.trim() ? `${paragraph}\n${line}` : ''
	}
	if (fence) return true
	let open = 0
	for (const [run] of paragraph.matchAll(/`+/g))
		open = open === 0 ? run.length : run.length === open ? 0 : open
	return open > 0
}

/**
 * `piece` put behind `before` as a text of its own. A piece with nothing to read is only appended:
 * the caller asks again with the next one, so the same words get the same break however they arrive.
 */
export function joinText(before: string, piece: string): string {
	const rest = piece.trimStart()
	const lead = before + piece.slice(0, piece.length - rest.length)
	return lead + textSeam(lead, rest) + rest
}

/** Which message, and which text part of it, a piece of a reply belongs to; none when unsaid. */
export function replyPiece(event: {
	readonly messageId?: string
	readonly textPart?: { readonly id: string }
}): string | undefined {
	return event.messageId ? `${event.messageId}\n${event.textPart?.id ?? ''}` : undefined
}
