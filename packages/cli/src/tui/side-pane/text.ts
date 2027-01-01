/**
 * The text of the side pane as rows, and moving through it.
 *
 * A place is a line of the file and a row inside that line, so a long line that is cut differently
 * at another width, or a file that changed on disk, keeps the reader where they were. Only the lines
 * on screen are cut to rows. Pure.
 */

import { basename } from 'node:path'

import stringWidth from 'string-width'

import { colourLines, grammarOf, grammarState } from '../code-highlight.js'
import { type MarkdownRow, codeLineRows, markdownRows } from '../fullscreen/markdown-rows.js'
import { terminalDisplayText } from '../terminal-display.js'
import { theme } from '../theme.js'

export interface PaneText {
	readonly lines: number
	rows(line: number): readonly MarkdownRow[]
}

export interface PanePosition {
	readonly line: number
	readonly row: number
}

export const PANE_TOP: PanePosition = { line: 0, row: 0 }

/** The word the syntax colours know a file by: its ending, or its whole name (`Dockerfile`). */
export function languageOfFile(path: string): string | undefined {
	const name = basename(path)
	const ending = name.slice(name.lastIndexOf('.') + 1)
	return [ending, name].find((word) => grammarOf(word) !== undefined)
}

/** A Markdown file reads as a document, unless a line of it was asked for. */
export function readsAsDocument(path: string, line: number | undefined): boolean {
	return line === undefined && languageOfFile(path) === 'md'
}

/**
 * Tabs as blanks up to the next multiple of four. A tab sent to the terminal would jump to a stop of
 * the whole screen, and the pane does not start at one.
 */
function expandTabs(line: string): string {
	if (!line.includes('\t')) return line
	let out = ''
	for (const part of line.split(/(\t)/u))
		out += part === '\t' ? ' '.repeat(4 - (stringWidth(out) % 4)) : part
	return out
}

export function paneText(source: string, path: string, width: number, document: boolean): PaneText {
	const text = source.startsWith('\ufeff') ? source.slice(1) : source
	if (document) {
		const rows = markdownRows(text, width, theme.text.primary)
		return { lines: rows.length, rows: (line) => rows.slice(line, line + 1) }
	}
	const lines = terminalDisplayText(text).split('\n').map(expandTabs)
	if (lines.length > 1 && lines.at(-1) === '') lines.pop()
	const language = languageOfFile(path)
	grammarState(language)
	const coloured = colourLines(language, lines)?.lines
	const cut = new Map<number, readonly MarkdownRow[]>()
	return {
		lines: lines.length,
		rows: (line) => {
			const kept = cut.get(line)
			if (kept) return kept
			const words = lines[line] ?? ''
			const made = codeLineRows(words, coloured?.[line] ?? [{ text: words }], width, 0, [])
			cut.set(line, made)
			return made
		},
	}
}

/** `by` rows on from a place (back where it is negative), never past either end. */
export function stepRows(text: PaneText, from: PanePosition, by: number): PanePosition {
	let { line, row } = from
	for (let left = Math.abs(by); left > 0; left--) {
		if (by > 0) {
			if (row + 1 < text.rows(line).length) row++
			else if (line + 1 < text.lines) {
				line++
				row = 0
			} else break
		} else if (row > 0) row--
		else if (line > 0) {
			line--
			row = text.rows(line).length - 1
		} else break
	}
	return { line, row }
}

/** The last place a window of `height` rows may start at, so it ends with the file. */
export function endPosition(text: PaneText, height: number): PanePosition {
	const line = Math.max(0, text.lines - 1)
	return stepRows(text, { line, row: Math.max(0, text.rows(line).length - 1) }, 1 - height)
}

/** `at` where the text allows it: inside it, and not past {@link endPosition}. */
export function settlePosition(text: PaneText, at: PanePosition, height: number): PanePosition {
	const line = Math.min(at.line, Math.max(0, text.lines - 1))
	const row = line === at.line ? Math.min(at.row, Math.max(0, text.rows(line).length - 1)) : 0
	const end = endPosition(text, height)
	return line > end.line || (line === end.line && row > end.row) ? end : { line, row }
}

/** The line a link names (counted from 1), or the last one of a shorter file, in the middle. */
export function positionOfLine(text: PaneText, line: number, height: number): PanePosition {
	const to = { line: Math.max(0, Math.min(line, text.lines) - 1), row: 0 }
	return settlePosition(text, stepRows(text, to, -Math.floor((height - 1) / 2)), height)
}

/** The rows of a window that starts at `at`, each with the line it is of. */
export function windowRows(
	text: PaneText,
	at: PanePosition,
	height: number,
): readonly { readonly line: number; readonly row: MarkdownRow }[] {
	const out: { line: number; row: MarkdownRow }[] = []
	for (let line = at.line; line < text.lines && out.length < height; line++) {
		const rows = text.rows(line)
		for (let i = line === at.line ? at.row : 0; i < rows.length && out.length < height; i++)
			out.push({ line, row: rows[i] as MarkdownRow })
	}
	return out
}
