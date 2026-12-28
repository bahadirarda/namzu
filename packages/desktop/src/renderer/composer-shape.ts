/**
 * What takes shape in the message box while a message is written: fenced code, the marks of a list
 * and web links, the three a sent message draws. The box stays plain text, so this only colours:
 * every character keeps its place, or the caret would no longer stand where the letters are.
 */
import { LINK, wholeAddress } from './person-format.js'

export interface ShapePiece {
	text: string
	kind?: 'code' | 'marker' | 'link'
}

/** A line that opens a fenced block, and one that may close it. */
const OPENING = /^ {0,3}(`{3,})[^`]*$/
const CLOSING = /^ {0,3}(`{3,})[ \t]*$/

/** The ticks of the fence still open after this line; none when no block is. */
function fenceAfter(open: number, line: string): number {
	if (!open) return OPENING.exec(line)?.[1]?.length ?? 0
	// A shorter fence inside the block is a line of the block.
	return (CLOSING.exec(line)?.[1]?.length ?? 0) >= open ? 0 : open
}
const MARKER = /^([ \t]*)([-*+]|\d{1,9}\.)(?= +\S)/

/** The text cut into its shaped and plain stretches; joined, they are the text again. */
export function draftShape(text: string): ShapePiece[] {
	const pieces: ShapePiece[] = []
	const add = (value: string, kind?: ShapePiece['kind']) => {
		if (!value) return
		const last = pieces.at(-1)
		if (last && last.kind === kind) last.text += value
		else pieces.push(kind ? { text: value, kind } : { text: value })
	}
	let fence = 0
	const lines = text.split('\n')
	for (const [index, line] of lines.entries()) {
		if (index) add('\n', fence ? 'code' : undefined)
		const was = fence
		fence = fenceAfter(fence, line)
		if (was || fence) {
			add(line, 'code')
			continue
		}
		let at = 0
		const marker = MARKER.exec(line)
		if (marker) {
			add(marker[1] ?? '')
			add(marker[2] ?? '', 'marker')
			at = marker[0].length
		}
		for (const match of line.matchAll(LINK)) {
			const whole = match[2] ? match[0] : wholeAddress(match[3] ?? '')
			if (match.index < at || !/https?:\/\/./.test(whole)) continue
			add(line.slice(at, match.index))
			add(whole, 'link')
			at = match.index + whole.length
		}
		add(line.slice(at))
	}
	return pieces
}

/** Whether the caret stands in a fenced block, where Enter adds a line instead of sending. */
export function caretInCode(value: string, caret: number): boolean {
	return value.slice(0, caret).split('\n').reduce(fenceAfter, 0) > 0
}
