/**
 * The Markdown behind a selection, for a copy that keeps its form.
 *
 * A selection gives one only when what it takes is whole blocks of replies: each
 * block is laid out again as the window lays it out, and the selected rows have
 * to be exactly those of a run of them. Anything else (part of a block, a
 * prompt, a tool row) is copied as the text that was selected, and as nothing
 * more; so is a selection of code alone, or of one unstyled paragraph.
 */

import { colsOnLine } from '../../workspaces/selection.js'
import {
	type BlockRange,
	parseInline,
	scanBlockRanges,
	unwrapMarkdownFences,
} from '../markdownParser.js'
import { terminalDisplayText } from '../terminal-display.js'
import { scrollTextWidth } from '../transcript-scroll.js'
import type { TranscriptMessage } from '../types.js'
import { sliceCells } from './cells.js'
import { rendersMarkdown } from './layout.js'
import { markdownRows } from './markdown-rows.js'
import type { FsRow } from './rows.js'
import { type Range, type Selection, rowsSource, selectionRange } from './selection.js'
import { type RowIndex, anchorAt } from './viewport.js'

/** The selected text rows of one message, in order, without the blank ones. */
interface Taken {
	readonly id: string
	readonly texts: string[]
	/** The first and last of those rows in the layout. */
	readonly first: number
	last: number
}

/** The rows the range covers, by message; null when it cuts a row or takes no text. */
function takenRows(
	rows: readonly FsRow[],
	index: RowIndex,
	cols: number,
	range: Range,
): readonly Taken[] | null {
	const taken: Taken[] = []
	const lines: number[] = []
	for (let line = range.start.line; line <= range.end.line; line++) {
		const row = rows[line]
		if (row && row.mark === undefined && row.text.trim() !== '') lines.push(line)
	}
	for (const [n, line] of lines.entries()) {
		const row = rows[line] as FsRow
		const covered = colsOnLine(range, line, cols)
		if (!covered) return null
		if (n === 0 && sliceCells(row.text, 0, covered[0]).trim() !== '') return null
		if (n === lines.length - 1 && sliceCells(row.text, covered[1], cols).trim() !== '') return null
		const { id } = anchorAt(index, line)
		if (taken.at(-1)?.id !== id) taken.push({ id, texts: [], first: line, last: line })
		const open = taken.at(-1) as Taken
		open.texts.push(row.text.trim())
		open.last = line
	}
	return taken.length > 0 ? taken : null
}

/** Where in `rows` the run `texts` stands, each start in order. */
function runsOf(rows: readonly string[], texts: readonly string[]): number[] {
	const found: number[] = []
	for (let at = 0; at + texts.length <= rows.length; at++) {
		if (texts.every((text, i) => rows[at + i] === text)) found.push(at)
	}
	return found
}

/**
 * How many runs reading the same as the one taken stand after it in its message.
 * Counted from the end, which a layout cut to the last part of a reply still has.
 */
function laterRuns(rows: readonly FsRow[], index: RowIndex, taken: Taken): number {
	const after: string[] = []
	for (let line = taken.first; line < rows.length; line++) {
		if (anchorAt(index, line).id !== taken.id) break
		const row = rows[line] as FsRow
		const text = row.text.trim()
		if (row.mark === undefined && text !== '') after.push(text)
	}
	return runsOf(after, taken.texts).length - 1
}

/**
 * The source of the run of whole blocks whose rows are exactly `texts`, or
 * null. `later` says which one, when the reply reads the same in more places.
 */
function blocksShowing(
	content: string,
	width: number,
	texts: readonly string[],
	later: number,
): { source: string; ranges: readonly BlockRange[] } | null {
	const source = unwrapMarkdownFences(terminalDisplayText(content))
	const ranges = scanBlockRanges(source)
	const flat: { text: string; block: number }[] = []
	ranges.forEach((range, block) => {
		const raw = source.slice(range.start, range.end)
		for (const row of markdownRows(range.kind === 'rule' ? `${raw}\n` : raw, width, '')) {
			const text = row.text.trim()
			if (text !== '') flat.push({ text, block })
		}
	})
	const at = runsOf(
		flat.map((row) => row.text),
		texts,
	).at(-1 - later)
	if (at === undefined) return null
	const first = flat[at]?.block as number
	const last = flat[at + texts.length - 1]?.block as number
	if (flat[at - 1]?.block === first || flat[at + texts.length]?.block === last) return null
	const run = ranges.slice(first, last + 1)
	return { source: source.slice(run[0]?.start, run[run.length - 1]?.end), ranges: run }
}

/** Whether copying `found` as its own text would lose nothing. */
function literal(found: { source: string; ranges: readonly BlockRange[] }): boolean {
	if (found.ranges.every((range) => range.kind === 'code')) return true
	if (found.ranges.length !== 1 || found.ranges[0]?.kind !== 'text') return false
	const spans = parseInline(found.source)
	return (
		spans.length === 1 && !spans[0]?.bold && !spans[0]?.italic && !spans[0]?.code && !spans[0]?.link
	)
}

/** The Markdown of what is selected, or undefined when the selection is to be copied as text. */
export function selectionMarkdown(
	rows: readonly FsRow[],
	index: RowIndex,
	columns: number,
	cols: number,
	selection: Selection,
	messages: readonly TranscriptMessage[],
): string | undefined {
	const range = selectionRange(rowsSource(rows, cols), selection)
	const taken = takenRows(rows, index, cols, range)
	if (!taken) return undefined
	const found: { source: string; ranges: readonly BlockRange[] }[] = []
	for (const one of taken) {
		const message = messages.find((m) => m.id === one.id)
		if (!message || !rendersMarkdown(message)) return undefined
		const later = laterRuns(rows, index, one)
		const blocks = blocksShowing(message.content, scrollTextWidth(columns), one.texts, later)
		if (!blocks) return undefined
		found.push(blocks)
	}
	if (found.every(literal)) return undefined
	return found.map((blocks) => blocks.source).join('\n\n')
}
