/**
 * The syntax colours of the code in a permission review: the rows of the card that are a
 * file's lines, coloured as the same code is in the diff the edit leaves behind.
 *
 * The review says which lines of its text are code (`ReviewCodeLine`); the card draws rows
 * wrapped from that text. Each block of marked lines is read whole, and each row is cut out
 * of the runs of the line it was wrapped from. Pure.
 */

import { type CodeKind, type CodeLine, colourBlock } from './code-highlight.js'
import { diffLanguage, syntaxCutter } from './diff-syntax.js'
import type { PermissionReviewRow, ReviewCodeLine } from './permission-review.js'
import { expandTabs, terminalDisplayText } from './terminal-display.js'

/** A row of the card that is (part of) a line of code. */
export interface ReviewCodeRow {
	/** The indent and sign at the start of the row, drawn as the row is today. */
	readonly sign: string
	readonly pieces: readonly { readonly text: string; readonly kind?: CodeKind }[]
}

/**
 * The rows that take syntax colour, by their index. `shown` is the text the rows were wrapped
 * from, and `skipped` what was cut from the front of the review's text to make it: the line
 * `marks` count from, and the columns of each.
 */
export function reviewCodeRows(
	shown: string,
	rows: readonly PermissionReviewRow[],
	marks: readonly ReviewCodeLine[],
	skipped: { readonly lines: number; readonly columns: number },
): ReadonlyMap<number, ReviewCodeRow> {
	const out = new Map<number, ReviewCodeRow>()
	// Tabs as the rows carry them, so the offsets below agree with theirs.
	const logical = expandTabs(terminalDisplayText(shown)).split('\n')
	const blocks = new Map<number, { at: number; column: number; path: string }[]>()
	for (const mark of marks) {
		const at = mark.line - skipped.lines
		const column = mark.column - skipped.columns
		if (logical[at] === undefined) continue
		const block = blocks.get(mark.block) ?? []
		block.push({ at, column, path: mark.path })
		blocks.set(mark.block, block)
	}
	const lines = new Map<number, { column: number; runs: CodeLine }>()
	for (const block of blocks.values()) {
		const runs = colourBlock(
			diffLanguage(block[0]?.path),
			block.map(({ at, column }) => (logical[at] as string).slice(column)),
		)
		if (!runs) continue
		block.forEach(({ at, column }, n) => {
			const line = runs[n]
			if (line) lines.set(at, { column, runs: line })
		})
	}
	if (lines.size === 0) return out

	let at = -1
	let start = 0
	let cut: ReturnType<typeof syntaxCutter> | undefined
	for (const row of rows) {
		if (!row.continuation) {
			at += 1
			start = 0
			const line = lines.get(at)
			cut = line ? syntaxCutter(line.runs) : undefined
		}
		const line = lines.get(at)
		if (line && cut) {
			const signed = Math.max(0, Math.min(row.text.length, line.column - start))
			out.set(row.index, {
				sign: row.text.slice(0, signed),
				pieces: cut(row.text.slice(signed)),
			})
		}
		start += row.text.length
	}
	return out
}
