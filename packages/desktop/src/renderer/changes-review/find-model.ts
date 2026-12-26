import { DEFAULT_COLLAPSED_CONTEXT_THRESHOLD, parseDiffFromFile } from '@pierre/diffs'
import type { DiffSide } from '../code-find.js'

/** One line of a diff as it is read from top to bottom. */
export interface DiffRow {
	side: DiffSide
	/** Counted from 1 on its side. */
	line: number
	text: string
	/** Among unchanged lines that are not drawn until they are opened. */
	folded: boolean
}

const bare = (line: string | undefined) => (line ?? '').replace(/\r?\n$/, '')

/**
 * Every line of a file's diff, the unchanged ones between the changes too: what is searched is
 * the file as the review can show it, not only what stands on screen.
 */
export function diffRows(
	before: string,
	after: string,
	/** A diff that shows every line has none folded. */
	whole: boolean,
): DiffRow[] {
	const rows: DiffRow[] = []
	if (before === after) return rows
	const diff = parseDiffFromFile({ name: 'a', contents: before }, { name: 'a', contents: after })
	const addition = (index: number, folded: boolean) =>
		rows.push({
			side: 'additions',
			line: index + 1,
			text: bare(diff.additionLines[index]),
			folded,
		})
	const gap = (from: number, to: number) => {
		const folded = !whole && to - from > DEFAULT_COLLAPSED_CONTEXT_THRESHOLD
		for (let index = from; index < to; index++) addition(index, folded)
	}
	let next = 0
	for (const hunk of diff.hunks) {
		gap(next, hunk.additionLineIndex)
		next = hunk.additionLineIndex
		for (const part of hunk.hunkContent) {
			if (part.type === 'context') {
				for (let index = 0; index < part.lines; index++)
					addition(part.additionLineIndex + index, false)
				next = part.additionLineIndex + part.lines
				continue
			}
			for (let index = 0; index < part.deletions; index++)
				rows.push({
					side: 'deletions',
					line: part.deletionLineIndex + index + 1,
					text: bare(diff.deletionLines[part.deletionLineIndex + index]),
					folded: false,
				})
			for (let index = 0; index < part.additions; index++)
				addition(part.additionLineIndex + index, false)
			next = part.additionLineIndex + part.additions
		}
	}
	gap(next, diff.additionLines.length)
	return rows
}

/** A line of a patch written as text, and where its words begin in that text. */
export interface PatchRow extends DiffRow {
	at: number
}

/**
 * The lines of a unified patch, for a diff too large to be drawn as one: the patch is what stands
 * on screen then. Each line also knows its side and number, for when the person asks for the whole.
 */
export function patchRows(patch: string, base = 0): PatchRow[] {
	const rows: PatchRow[] = []
	let old = 0
	let next = 0
	let inHunk = false
	let offset = 0
	for (const line of patch.split('\n')) {
		const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
		const mark = line[0]
		if (head) {
			old = Number(head[1])
			next = Number(head[2])
			inHunk = true
		} else if (inHunk && (mark === ' ' || mark === '+' || mark === '-')) {
			const side = mark === '-' ? 'deletions' : 'additions'
			rows.push({
				side,
				line: side === 'deletions' ? old : next,
				text: line.slice(1),
				folded: false,
				at: base + offset + 1,
			})
			if (mark !== '+') old++
			if (mark !== '-') next++
		}
		offset += line.length + 1
	}
	return rows
}
