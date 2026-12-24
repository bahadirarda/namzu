/**
 * What goes between two messages of one reply. Nothing when the sentence plainly runs on (space at the seam, no line break in
 * it and no closing punctuation before it) or when the seam is inside code, where a line would
 * change what the code says. Otherwise what makes them two paragraphs. `after` begins visibly.
 */
export function textSeam(before: string, after: string): string {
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
 * `piece` put behind `before` as a text of its own. The break stands before the first thing to read,
 * so a text gets the same one whether it arrives whole or in deltas.
 */
export function joinText(before: string, piece: string): string {
	const rest = piece.trimStart()
	const lead = before + piece.slice(0, piece.length - rest.length)
	return lead + textSeam(lead, rest) + rest
}
