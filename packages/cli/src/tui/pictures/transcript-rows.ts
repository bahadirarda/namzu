/** The rows a picture takes under the row of the conversation that names it. */

import type { FsMessageRows } from '../fullscreen/layout.js'
import type { FsRow } from '../fullscreen/rows.js'
import type { TranscriptMessage } from '../types.js'
import { MAX_ROWS, PREVIEW_COLUMNS, PREVIEW_ROWS, fitCells } from './fit.js'
import { type PictureSource, pictureFile } from './source.js'

/** One row of a picture's box, on a row of the window. */
export interface PictureCells {
	readonly source: PictureSource
	/** Which row of the box this is, from 0. */
	readonly line: number
	readonly cols: number
	readonly rows: number
	/** Blank cells before it, to stand under the text it belongs to. */
	readonly indent: number
	/** What a click flips between small and large. */
	readonly toggle: string
}

/**
 * The key a picture of a message is enlarged by. `at` is which of the message's pictures it is: the
 * same file may be attached twice.
 */
export function pictureToggle(messageId: string, at: number | ''): string {
	return `${messageId}\u0000${at}`
}

/** The blanks and the `└` a result row opens with. */
const HANG = /^[ └]*/

/** The text the rows of a group start under (`⎿  `). */
const GROUP_INDENT = 3

function pictureRows(
	under: FsRow,
	message: TranscriptMessage,
	path: string,
	at: number,
	indent: number,
	width: number,
	enlarged: ReadonlySet<string>,
	click: boolean,
): FsRow[] {
	const source = pictureFile(path)
	const room = width - indent
	if (!source || room < 1) return []
	const toggle = pictureToggle(message.id, at)
	const small = fitCells(source, Math.min(PREVIEW_COLUMNS, room), PREVIEW_ROWS)
	const large = fitCells(source, room, MAX_ROWS, true)
	const box = enlarged.has(toggle) ? large : small
	const opens = click && (large.cols !== small.cols || large.rows !== small.rows)
	return Array.from({ length: box.rows }, (_, line) => ({
		glyph: ' ',
		glyphColor: under.glyphColor,
		text: '',
		color: under.color,
		joins: null,
		lead: 0,
		...(opens ? { opens: true as const } : {}),
		picture: { source, line, cols: box.cols, rows: box.rows, indent, toggle },
	}))
}

/**
 * The block with its pictures in: each under the row that names it, and the
 * pictures a group of reads looked at under the group. A block with none is
 * returned as it was.
 */
export function withPictureRows(
	block: FsMessageRows,
	message: TranscriptMessage,
	width: number,
	enlarged: ReadonlySet<string>,
	click: boolean,
): FsMessageRows {
	const read = message.shell === undefined ? (message.group?.pictures ?? []) : []
	if (read.length === 0 && !block.rows.some((row) => row.pictureFile !== undefined)) return block
	const rows: FsRow[] = []
	let drawn = 0
	for (const row of block.rows) {
		rows.push(row)
		if (row.pictureFile === undefined) continue
		// A row that names its picture in words hangs it under them, however the words wrapped.
		const indent =
			row.pictureFile === message.picture ? (HANG.exec(message.content)?.[0].length ?? 0) : 0
		const at = drawn++
		rows.push(...pictureRows(row, message, row.pictureFile, at, indent, width, enlarged, click))
	}
	const last = block.rows.at(-1)
	if (last)
		for (const path of read)
			rows.push(...pictureRows(last, message, path, drawn++, GROUP_INDENT, width, enlarged, click))
	return { gap: block.gap, rows }
}
