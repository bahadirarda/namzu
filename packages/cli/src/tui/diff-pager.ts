/**
 * A change set as a document that can be scrolled without drawing all of it.
 *
 * The document is a list of blocks, a long hunk cut into pieces, and a position
 * is a block and a row inside it. Only the blocks a move passes are turned into
 * terminal rows, so a key press costs the same on a patch of millions of lines
 * as on a small one. A hunk's syntax is read whole, before it is cut, when the
 * first of its pieces is drawn. Pure: `DiffScreen.tsx` paints what this returns.
 */

import type { ToolDiffHunk } from '@namzu/sdk'

import { hunkColours } from './diff-syntax.js'
import {
	type DiffViewRow,
	HUNK_GAP,
	beginsLine,
	diffViewRows,
	expandTabs,
	wrapText,
} from './diff-view.js'
import { wrapWords } from './shell-cell.js'
import { terminalDisplayText } from './terminal-display.js'
import { type ChangeSet, changeTotals, fileHeading } from './workspace-diff.js'

/** Lines of a hunk turned into rows at once. */
const CHUNK_LINES = 200
/** Characters of one line turned into rows at once: a longer line is drawn a stretch at a time. */
const CHUNK_CHARS = 2000

export type PagerBlock =
	| {
			readonly kind: 'text'
			readonly text: string
			readonly tone?: 'muted' | 'warn' | 'heading'
			/** Set on the heading of a file: its place among the files. */
			readonly file?: number
			/** Set on a row of the list of files: the file it names. Such a row is never wrapped. */
			readonly listed?: number
			/** The file's path, on its heading and on its row in the list. */
			readonly path?: string
	  }
	| {
			readonly kind: 'hunk'
			readonly hunk: ToolDiffHunk
			readonly gutter: number
			readonly removedBefore: number
			/** A later stretch of a long line. */
			readonly continued?: true
			/** The whole hunk this is a piece of, and where the piece starts in it: for its syntax. */
			readonly source?: {
				readonly hunk: ToolDiffHunk
				readonly path: string
				readonly start: number
			}
	  }

/** A long line as stretches of it, each with the line's own marker. */
function stretches(line: string): string[] {
	const marker = line[0] ?? ' '
	const out: string[] = []
	for (let start = 1; start < line.length; ) {
		let end = start + CHUNK_CHARS
		const last = line.charCodeAt(end - 1)
		if (last >= 0xd800 && last <= 0xdbff) end -= 1
		out.push(marker + line.slice(start, end))
		start = end
	}
	return out
}

function pieces(hunk: ToolDiffHunk, path: string): PagerBlock[] {
	const { lines } = hunk
	const gutter = String(hunk.oldStart + lines.length).length + 1
	const blocks: PagerBlock[] = []
	let number = hunk.oldStart
	// Removed lines of the run a piece starts in: they do not move `number`.
	let removed = 0
	// `start` is where the part lies in the hunk; a stretch of a long line has no syntax.
	const push = (part: string[], continued: boolean, start?: number) =>
		blocks.push({
			kind: 'hunk',
			gutter,
			removedBefore: removed,
			hunk: { ...hunk, oldStart: number, lines: part },
			...(continued ? { continued: true as const } : {}),
			...(start === undefined ? {} : { source: { hunk, path, start } }),
		})
	const long = (line: string) => line.length > CHUNK_CHARS + 1
	for (let start = 0; start < lines.length; ) {
		let end = start
		while (end < lines.length && end - start < CHUNK_LINES && !long(lines[end] as string)) end += 1
		const alone = end === start
		if (alone) end += 1
		// A note about a line stays with it.
		while (lines[end]?.startsWith('\\')) end += 1
		const part = lines.slice(start, end)
		if (alone) {
			const [line, ...notes] = part as [string, ...string[]]
			const cut = stretches(line)
			cut.forEach((stretch, at) =>
				push(at === cut.length - 1 ? [stretch, ...notes] : [stretch], at > 0),
			)
		} else push(part, false, start)
		for (const line of part) {
			if (line.startsWith('-')) removed += 1
			else if (!line.startsWith('\\')) {
				number += 1
				removed = 0
			}
		}
		start = end
	}
	return blocks
}

/** The code of a line as it is drawn here. */
const safeCode = (code: string): string => terminalDisplayText(expandTabs(code))

/** A line as it is drawn, made only for the pieces the screen reaches. */
function drawable(line: string): string {
	return `${line[0] ?? ' '}${safeCode(line.slice(1))}`
}

/** The syntax runs of the lines of one piece, read from its whole hunk. */
function pieceColours(block: PagerBlock & { readonly kind: 'hunk' }) {
	const { source } = block
	if (!source) return undefined
	const whole = hunkColours(source.hunk, source.path, safeCode, 'safe')
	return whole?.slice(source.start, source.start + block.hunk.lines.length)
}

/** `list` names every file above the changes, where there is more than one. */
export function pagerBlocks(
	set: ChangeSet,
	{ list = false }: { readonly list?: boolean } = {},
): PagerBlock[] {
	if (set.kind === 'unavailable') return [{ kind: 'text', text: set.reason, tone: 'warn' }]
	const blocks: PagerBlock[] = set.problems.map((text) => ({ kind: 'text', text, tone: 'warn' }))
	if (set.files.length === 0 && set.problems.length === 0) {
		blocks.push({ kind: 'text', text: set.empty })
	}
	if (set.files.length > 0) blocks.push({ kind: 'text', text: changeTotals(set.files) })
	for (const note of set.notes) blocks.push({ kind: 'text', text: note, tone: 'muted' })
	if (list && set.files.length > 1) {
		blocks.push({ kind: 'text', text: '' })
		set.files.forEach((file, index) =>
			blocks.push({ kind: 'text', text: fileHeading(file), listed: index, path: file.path }),
		)
	}
	set.files.forEach((file, index) => {
		blocks.push({ kind: 'text', text: '' })
		blocks.push({
			kind: 'text',
			text: fileHeading(file),
			tone: 'heading',
			file: index,
			path: file.path,
		})
		file.hunks.forEach((hunk, at) => {
			if (at > 0) blocks.push({ kind: 'text', text: HUNK_GAP, tone: 'muted' })
			blocks.push(...pieces(hunk, file.path))
		})
		if (file.notice) blocks.push({ kind: 'text', text: file.notice, tone: 'muted' })
	})
	return blocks
}

export type PagerRow =
	| { readonly kind: 'diff'; readonly row: DiffViewRow }
	| {
			readonly kind: 'text'
			readonly text: string
			readonly tone?: 'muted' | 'warn' | 'heading'
			readonly listed?: number
	  }

export interface PagerPosition {
	readonly block: number
	readonly row: number
}

export const PAGER_TOP: PagerPosition = { block: 0, row: 0 }

/** A position that a new read or another width leaves at its line. */
export interface PagerPlace extends PagerPosition {
	/** The line of the block that `row` is counted from; absent, its first. */
	readonly line?: number
}

/** The lines of a block that are drawn as lines: a note about one is drawn on it. */
const linesOf = (block: PagerBlock | undefined): readonly string[] =>
	block?.kind === 'hunk' ? block.hunk.lines.filter((line) => !line.startsWith('\\')) : []

/**
 * Where line `line` of block `block` is among the blocks `after`, both the blocks of one file:
 * found when it is in what the two have alike at their start or at their end, which everything
 * outside one edit is.
 */
function carryLine(
	before: readonly PagerBlock[],
	block: number,
	line: number,
	after: readonly PagerBlock[],
): { readonly block: number; readonly line: number } | undefined {
	const old = before.flatMap(linesOf)
	const now = after.flatMap(linesOf)
	const most = Math.min(old.length, now.length)
	let start = 0
	while (start < most && old[start] === now[start]) start += 1
	let end = 0
	while (end < most - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end += 1
	const was = before.slice(0, block).flatMap(linesOf).length + line
	let to = was < start ? was : was >= old.length - end ? was + now.length - old.length : -1
	if (to < 0) return undefined
	for (const [index, candidate] of after.entries()) {
		const { length } = linesOf(candidate)
		if (to < length) return { block: index, line: to }
		to -= length
	}
	return undefined
}

/** The blocks of the file whose heading is at `heading`, the heading itself the first. */
function fileBlocks(blocks: readonly PagerBlock[], heading: number): readonly PagerBlock[] {
	const next = blocks.findIndex(
		(block, index) => index > heading && block.kind === 'text' && block.file !== undefined,
	)
	return blocks.slice(heading, next < 0 ? undefined : next)
}

/** Where the heading of a file is, or -1; the file by its place or its path, or the first of all. */
const headingOf = (blocks: readonly PagerBlock[], of?: number | string): number =>
	blocks.findIndex(
		(block) =>
			block.kind === 'text' &&
			block.file !== undefined &&
			(of === undefined || of === block.file || of === block.path),
	)

/**
 * The place in `after` that a reader at `at` in `before` was: the same file, and in it the same
 * line, or the change nearest to it where that line cannot be told. A file that is gone leaves them
 * at the one in its place.
 */
export function carryPosition(
	before: readonly PagerBlock[],
	at: PagerPlace,
	after: readonly PagerBlock[],
): PagerPlace {
	const was = before[at.block]
	if (was?.kind === 'text' && was.listed !== undefined) {
		const row = after.findIndex(
			(block) => block.kind === 'text' && block.listed !== undefined && block.path === was.path,
		)
		return row < 0 ? PAGER_TOP : { block: row, row: 0 }
	}
	let from = Math.min(at.block, before.length - 1)
	let heading: PagerBlock | undefined
	for (; from >= 0; from -= 1) {
		heading = before[from]
		if (heading?.kind === 'text' && heading.file !== undefined) break
	}
	// Above the first file: what is said there is as good as the same.
	if (from < 0 || heading?.kind !== 'text') {
		const first = headingOf(after)
		return at.block < (first < 0 ? after.length : first) ? at : PAGER_TOP
	}
	const { path, file = 0 } = heading
	const to = headingOf(after, path)
	if (to < 0) {
		const files = after.filter((block) => block.kind === 'text' && block.file !== undefined).length
		const next = headingOf(after, Math.min(file, files - 1))
		return next < 0 ? PAGER_TOP : { block: next, row: 0 }
	}
	const offset = at.block - from
	const inFile = fileBlocks(after, to)
	const end = to + inFile.length
	if (was?.kind !== 'hunk') return { block: Math.min(to + offset, end - 1), row: at.row }
	const same = carryLine(fileBlocks(before, from), offset, at.line ?? 0, inFile)
	if (same) return { block: to + same.block, line: same.line, row: at.row }
	let nearest: { block: number; lines: number; blocks: number } | undefined
	for (let block = to + 1; block < end; block += 1) {
		const here = after[block]
		if (here?.kind !== 'hunk') continue
		const lines = Math.abs(here.hunk.oldStart - was.hunk.oldStart)
		const blocks = Math.abs(block - to - offset)
		if (!nearest || lines < nearest.lines || (lines === nearest.lines && blocks < nearest.blocks))
			nearest = { block, lines, blocks }
	}
	return nearest ? { ...at, block: nearest.block } : { block: to, row: 0 }
}

export function createPager(blocks: readonly PagerBlock[], width: number) {
	const drawn = new Map<number, readonly PagerRow[]>()
	const rowsOf = (index: number): readonly PagerRow[] => {
		const known = drawn.get(index)
		if (known) return known
		const block = blocks[index]
		const rows: readonly PagerRow[] = !block
			? []
			: block.kind === 'hunk'
				? diffViewRows([{ ...block.hunk, lines: block.hunk.lines.map(drawable) }], {
						width,
						colours: [pieceColours(block)],
						gutter: block.gutter,
						removedBefore: block.removedBefore,
						whole: true,
						...(block.continued ? { continued: true } : {}),
					}).map((row) => ({ kind: 'diff' as const, row }))
				: block.listed !== undefined
					? [{ kind: 'text', text: block.text, listed: block.listed }]
					: (block.path === undefined ? wrapWords : wrapText)(block.text, width).map((text) => ({
							kind: 'text' as const,
							text,
							...(block.tone ? { tone: block.tone } : {}),
						}))
		// Only the neighbourhood of the screen is worth keeping.
		if (drawn.size > 64) drawn.clear()
		drawn.set(index, rows)
		return rows
	}

	const up = (from: PagerPosition, count: number): PagerPosition => {
		let { block, row } = from
		row -= count
		while (row < 0 && block > 0) {
			block -= 1
			row += rowsOf(block).length
		}
		return { block, row: Math.max(0, row) }
	}

	/** How many rows there are from `from`, counted no further than `most`. */
	const left = (from: PagerPosition, most: number): number => {
		let total = -from.row
		for (let block = from.block; block < blocks.length && total < most; block += 1) {
			total += rowsOf(block).length
		}
		return Math.min(total, most)
	}

	/** A position that leaves no blank under the last row while rows are left above. */
	const fill = (from: PagerPosition, height: number): PagerPosition => {
		const have = left(from, height)
		return have >= height ? from : up(from, height - have)
	}

	const fileAt = (block: number): number | undefined => {
		const found = blocks[block]
		return found?.kind === 'text' ? found.file : undefined
	}

	/** The rows of a block that a line begins on. */
	const begins = (block: number): readonly number[] =>
		rowsOf(block).flatMap((row, index) =>
			row.kind === 'diff' && (index === 0 || beginsLine(row.row)) ? [index] : [],
		)

	return {
		up,
		/** `at` where these blocks have it, with no blank left under the last row. */
		settle(at: PagerPlace, height: number): PagerPosition {
			const block = Math.max(0, Math.min(at.block, blocks.length - 1))
			const last = Math.max(0, rowsOf(block).length - 1)
			const line = at.line ? (begins(block)[at.line] ?? last) : 0
			return fill({ block, row: block === at.block ? Math.min(line + at.row, last) : 0 }, height)
		},
		/** The same place, held by its line. */
		placeOf(at: PagerPosition): PagerPlace {
			const starts = begins(at.block)
			const line = starts.filter((row) => row <= at.row).length - 1
			return line < 1 ? at : { block: at.block, line, row: at.row - (starts[line] ?? 0) }
		},
		/** The heading of one file. */
		atFile(file: number, height: number): PagerPosition {
			return fill({ block: Math.max(0, headingOf(blocks, file)), row: 0 }, height)
		},
		down(from: PagerPosition, count: number, height: number): PagerPosition {
			let block = from.block
			let row = from.row + count
			while (block < blocks.length - 1 && row >= rowsOf(block).length) {
				row -= rowsOf(block).length
				block += 1
			}
			return fill({ block, row: Math.min(row, Math.max(0, rowsOf(block).length - 1)) }, height)
		},
		end(height: number): PagerPosition {
			const last = blocks.length - 1
			return up({ block: Math.max(0, last), row: rowsOf(last).length }, height)
		},
		/** The heading of the next file, or of the one before. */
		toFile(from: PagerPosition, step: 1 | -1, height: number): PagerPosition {
			// Going back from inside a file goes to its own heading first.
			let block = step === -1 && from.row > 0 ? from.block : from.block + step
			while (block >= 0 && block < blocks.length) {
				if (fileAt(block) !== undefined) return fill({ block, row: 0 }, height)
				block += step
			}
			return step === 1 ? from : PAGER_TOP
		},
		/** The file the top row belongs to. */
		fileOf(from: PagerPosition): number | undefined {
			for (let block = Math.min(from.block, blocks.length - 1); block >= 0; block -= 1) {
				const file = fileAt(block)
				if (file !== undefined) return file
			}
			return undefined
		},
		view(from: PagerPosition, height: number): PagerRow[] {
			const rows: PagerRow[] = []
			let skip = from.row
			for (let block = from.block; block < blocks.length && rows.length < height; block += 1) {
				rows.push(...rowsOf(block).slice(skip, skip + height - rows.length))
				skip = 0
			}
			return rows
		},
	}
}
