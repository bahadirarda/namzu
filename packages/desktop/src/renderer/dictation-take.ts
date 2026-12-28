/**
 * What one dictation wrote into the message box. Words go where the caret is, spaced from what they
 * meet, and the stretches written are followed while the person edits around them, so that
 * cancelling takes out those and nothing of the person's.
 */
import { spaced } from '../shared/spacing.js'
import { type PasteRange, trackEdit } from './paste-ranges.js'

/** A stretch this dictation wrote; `replaced` is what was selected where it went. */
interface Piece extends PasteRange {
	readonly replaced: string
}

function stretch(source: string, start: number, end: number, replaced: string): Piece {
	return { start, end, text: source.slice(start, end), replaced }
}

export class DictationTake {
	private pieces: readonly Piece[] = []
	/** The person has changed something inside what was written. */
	private changed = false

	/** `text` is the box as the dictation began. */
	constructor(private text: string) {}

	/** The box changed by other hands; `from` is where the change began, when that is known. */
	follow(text: string, from?: number): void {
		if (text === this.text) return
		const pieces = trackEdit(this.pieces, this.text, text, from) as readonly Piece[]
		if (pieces.length < this.pieces.length) this.changed = true
		this.pieces = pieces
		this.text = text
	}

	/** The box with `words` written over [start, end), and where the caret is then. */
	write(text: string, start: number, end: number, words: string): { text: string; caret: number } {
		this.follow(text)
		const before = text.slice(0, start)
		const after = text.slice(end)
		const head = `${spaced(before, words) ? ' ' : ''}${words}`
		const written = `${head}${spaced(words, after) ? ' ' : ''}`
		const next = `${before}${written}${after}`
		const delta = written.length - (end - start)
		const kept: Piece[] = []
		let replaced = ''
		let at = start
		for (const piece of this.pieces) {
			if (piece.end <= start) kept.push(piece)
			else if (piece.start >= end)
				kept.push({ ...piece, start: piece.start + delta, end: piece.end + delta })
			else {
				// The words land on or inside an earlier stretch: what is left of it stays followed.
				replaced += text.slice(at, Math.max(at, piece.start))
				if (piece.start >= start && piece.end <= end) replaced += piece.replaced
				at = Math.min(end, piece.end)
				if (piece.start < start) kept.push(stretch(text, piece.start, start, piece.replaced))
				if (piece.end > end)
					kept.push(
						stretch(
							next,
							end + delta,
							piece.end + delta,
							piece.start < start ? '' : piece.replaced,
						),
					)
			}
		}
		replaced += text.slice(at, end)
		kept.push(stretch(next, start, start + written.length, replaced))
		this.pieces = kept.sort((a, b) => a.start - b.start)
		this.text = next
		return { text: next, caret: start + head.length }
	}

	/**
	 * The box with `words` in the place of all this dictation wrote, where that began and where the
	 * caret is then. Nothing where it is not one stretch still as it was written: then the box is left
	 * as it is.
	 */
	replace(text: string, words: string): { text: string; start: number; caret: number } | undefined {
		this.follow(text)
		const first = this.pieces[0]
		const last = this.pieces.at(-1)
		const whole =
			!this.changed &&
			this.pieces.every(
				(piece, at) =>
					text.slice(piece.start, piece.end) === piece.text &&
					(at === 0 || this.pieces[at - 1]?.end === piece.start),
			)
		if (!first || !last || !whole) return undefined
		const before = text.slice(0, first.start)
		const after = text.slice(last.end)
		const head = `${spaced(before, words) ? ' ' : ''}${words}`
		const written = `${head}${spaced(words, after) ? ' ' : ''}`
		const next = `${before}${written}${after}`
		// What the dictation wrote over comes back with a cancel, as it did before.
		const replaced = this.pieces.map((piece) => piece.replaced).join('')
		this.pieces = [stretch(next, first.start, first.start + written.length, replaced)]
		this.text = next
		return { text: next, start: first.start, caret: first.start + head.length }
	}

	/**
	 * The box without what this dictation wrote, with what it replaced put back. `caret` is where the
	 * first of it stood; nothing when nothing of it was left to take out.
	 */
	remove(text: string): { text: string; caret?: number } {
		this.follow(text)
		let out = text
		let caret: number | undefined
		// From the end, so the places further forward stay where they are.
		for (const piece of [...this.pieces].reverse()) {
			if (out.slice(piece.start, piece.end) !== piece.text) continue
			out = `${out.slice(0, piece.start)}${piece.replaced}${out.slice(piece.end)}`
			caret = piece.start + piece.replaced.length
		}
		this.pieces = []
		this.text = out
		return { text: out, ...(caret === undefined ? {} : { caret }) }
	}
}
