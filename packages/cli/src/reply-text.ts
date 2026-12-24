/**
 * The line breaks that make `after` a paragraph of its own behind `before`: none where either is
 * empty or the two already stand a blank line apart.
 */
export function paragraphBreak(before: string, after: string): string {
	const head = before.trimEnd()
	if (!head || !after) return ''
	const gap = before.slice(head.length) + after.slice(0, after.length - after.trimStart().length)
	return '\n'.repeat(Math.max(0, 2 - (gap.split('\n').length - 1)))
}

/** Which message, and which text part of it, a piece of a reply belongs to; none when unsaid. */
export function replyPiece(event: {
	readonly messageId?: string
	readonly textPart?: { readonly id: string }
}): string | undefined {
	return event.messageId ? `${event.messageId}\n${event.textPart?.id ?? ''}` : undefined
}
