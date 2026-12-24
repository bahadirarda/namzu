/**
 * What goes between two texts of one reply that something else lay between (a hosted search, a tool
 * call, a thought). Nothing when the sentence plainly runs on: space at the seam, no line break in
 * it and no closing punctuation before it. Otherwise what makes them two paragraphs.
 */
export function textSeam(before: string, after: string): string {
	const head = before.trimEnd()
	if (!head) return ''
	const tail = after.trimStart()
	const gap = before.slice(head.length) + after.slice(0, after.length - tail.length)
	if (tail && gap && !gap.includes('\n') && !/[.!?:]$/.test(head)) return ''
	return '\n'.repeat(Math.max(0, 2 - (gap.split('\n').length - 1)))
}

/** Enough of what was sent to read a seam from. */
const TAIL = 256

/** Follows the text of one response as it streams. */
export class TextSeams {
	private tail = ''
	private parted = false
	/** Something that is not text began. */
	part(): void {
		this.parted = true
	}
	/** What to send before `text`, the next piece of the reply. */
	before(text: string): string {
		const seam = this.parted ? textSeam(this.tail, text) : ''
		this.parted = false
		this.tail = (this.tail + seam + text).slice(-TAIL)
		return seam
	}
}
