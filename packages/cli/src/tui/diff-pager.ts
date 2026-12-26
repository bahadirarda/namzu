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
import { type DiffViewRow, HUNK_GAP, diffViewRows, expandTabs, wrapText } from './diff-view.js'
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

export function pagerBlocks(set: ChangeSet): PagerBlock[] {
	if (set.kind === 'unavailable') return [{ kind: 'text', text: set.reason, tone: 'warn' }]
	const blocks: PagerBlock[] = set.problems.map((text) => ({ kind: 'text', text, tone: 'warn' }))
	if (set.files.length === 0 && set.problems.length === 0) {
		blocks.push({ kind: 'text', text: set.empty })
	}
	if (set.files.length > 0) blocks.push({ kind: 'text', text: changeTotals(set.files) })
	for (const note of set.notes) blocks.push({ kind: 'text', text: note, tone: 'muted' })
	set.files.forEach((file, index) => {
		blocks.push({ kind: 'text', text: '' })
		blocks.push({ kind: 'text', text: fileHeading(file), tone: 'heading', file: index })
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
	| { readonly kind: 'text'; readonly text: string; readonly tone?: 'muted' | 'warn' | 'heading' }

export interface PagerPosition {
	readonly block: number
	readonly row: number
}

export const PAGER_TOP: PagerPosition = { block: 0, row: 0 }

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
				: wrapText(block.text, width).map((text) => ({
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

	return {
		up,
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
