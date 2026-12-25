/**
 * What goes between two texts of one reply that something else lay between (a hosted search, a tool
 * call, a thought). Nothing when the sentence plainly runs on (space at the seam, no line break in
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

/** Follows the text of one response as it streams. */
export class TextSeams {
	private text = ''
	private parted = false
	/** Something that is not text began. */
	part(): void {
		this.parted = true
	}
	/**
	 * The next piece of the reply as it is to be sent. A break is decided only when something to read
	 * arrives, so the same words get the same break however the stream was cut. `seam` is what was
	 * added and `at` where in the piece it stands.
	 */
	add(piece: string): { content: string; seam: string; at: number } {
		const at = piece.length - piece.trimStart().length
		const rest = piece.slice(at)
		let seam = ''
		if (this.parted && rest) {
			seam = textSeam(this.text + piece.slice(0, at), rest)
			this.parted = false
		}
		const content = piece.slice(0, at) + seam + rest
		this.text += content
		return { content, seam, at }
	}
}
