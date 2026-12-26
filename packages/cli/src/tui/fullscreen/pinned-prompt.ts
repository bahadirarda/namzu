/**
 * The prompt an answer on screen belongs to, held on the window's top line once
 * the prompt itself has scrolled above it.
 *
 * The line is drawn, never part of the rows: search, selection, copy and export
 * read the rows, so none of them sees it.
 */

import { terminalDisplayText } from '../terminal-display.js'
import { messageScrollRows } from '../transcript-scroll.js'
import type { TranscriptMessage } from '../types.js'
import { cellsOf, sliceCells, widthOf } from './cells.js'
import { MARK_ID } from './layout.js'
import { type RowIndex, anchorAt } from './viewport.js'

/** Narrower or shorter windows keep every line for the conversation. */
const MIN_COLUMNS = 16
const MIN_ROWS = 4
/** Characters of a prompt read for its line; a pasted file is not walked for one row. */
const PROMPT_HEAD = 512

/** A row the person sent as a prompt: not a `!` command's echo, not a notice. */
function isPrompt(message: TranscriptMessage): boolean {
	return message.role === 'user' && message.kind === undefined
}

/** The prompt above the message that owns `row`; null when that message is a prompt itself. */
function promptOver(
	ordered: readonly TranscriptMessage[],
	index: RowIndex,
	row: number,
): TranscriptMessage | null {
	let { id } = anchorAt(index, row)
	// The rule above the first unseen reply is no message: it stands with the one under it.
	if (id === MARK_ID) id = index.ids[index.ids.indexOf(MARK_ID) + 1] ?? ''
	let at = ordered.length - 1
	while (at >= 0 && ordered[at]?.id !== id) at--
	for (let i = at; i >= 0; i--) {
		const message = ordered[i] as TranscriptMessage
		if (isPrompt(message)) return i === at ? null : message
	}
	return null
}

/**
 * The prompt to hold on the top line of a window `height` rows of the
 * conversation tall whose last row is `to - 1`, or null. The line takes the
 * first row, so it stands only while the row that is then first still belongs
 * to an answer: at the turn of the next prompt it gives way to it.
 */
export function pinnedPrompt(
	ordered: readonly TranscriptMessage[],
	index: RowIndex,
	to: number,
	height: number,
	columns: number,
): TranscriptMessage | null {
	const first = to - height
	if (columns < MIN_COLUMNS || height < MIN_ROWS || first < 1 || index.total === 0) return null
	if (!promptOver(ordered, index, first)) return null
	return promptOver(ordered, index, first + 1)
}

/** The pinned line: the prompt's own row, on one line across `width` cells of text. */
export function pinnedPromptRow(prompt: TranscriptMessage, width: number) {
	const words = terminalDisplayText(
		[...prompt.content.slice(0, PROMPT_HEAD * 2)].slice(0, PROMPT_HEAD).join(''),
	)
		.split(/\s+/u)
		.filter((word) => word !== '')
		.join(' ')
	const { rows } = messageScrollRows({ id: prompt.id, role: 'user', content: 'x' }, false, width)
	const row = rows[0]
	const room = Math.max(1, width - 1)
	let text = words === '' ? '[attachments]' : words
	if (widthOf(text) > room) {
		// A wide character that would straddle the cut is left out whole.
		const cut = cellsOf(text).find((cell) => cell.at + cell.width > room - 1)?.at ?? room - 1
		text = `${sliceCells(text, 0, cut)}…`
	}
	return {
		glyph: row?.glyph ?? '›',
		glyphColor: row?.glyphColor ?? '',
		color: row?.color ?? '',
		tint: row?.tint,
		text: `${text}${' '.repeat(Math.max(0, width - widthOf(text)))}`,
	}
}
