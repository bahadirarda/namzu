/**
 * What a finished read or edit opens to in the conversation: the rows of the change, the lines that
 * were read, or the one notebook cell that changed. Built only from what the call recorded.
 */
import type { ProjectedToolCall } from '../shared/projection.js'
import { type PreviewRow, diffPreview } from './approval-preview.js'

export type StepCode =
	| {
			kind: 'diff'
			path: string
			/** The changed places in file order; each is drawn with its own lines around it. */
			hunks: PreviewRow[][]
			/** False where only the two fragments are known, so no line has a number in the file. */
			numbered: boolean
			/** The new text, or the old for a removal; absent when the record holds only a part of it. */
			copy?: { label: string; text: string }
			/** Part of the change is not in `hunks`. */
			cut?: true
	  }
	| { kind: 'read'; path: string; rows: PreviewRow[]; cut?: true }
	| {
			kind: 'cell'
			path: string
			title: string
			source: string
			change: 'replaced' | 'inserted' | 'deleted'
			cut?: true
	  }

/** The most rows of a change drawn from two fragments, which nothing else bounds. */
const MAX_ROWS = 400
/** A row the engine had to cut ends so, at this length; copying it would hand over less than the file holds. */
const CUT_ROW_CHARS = 500

const CELL_TITLES = { code: 'Code cell', markdown: 'Markdown cell', raw: 'Raw cell' } as const

function copyOf(added: string, removed: string): { label: string; text: string } | undefined {
	if (added) return { label: 'Copy new text', text: added }
	return removed ? { label: 'Copy removed text', text: removed } : undefined
}

function hunkRows(hunks: NonNullable<Extract<ToolFacts, { kind: 'edit' }>['hunks']>) {
	const added: string[] = []
	let cutRow = false
	const out = hunks.map((hunk) => {
		let before = hunk.oldStart
		let after = hunk.newStart
		return hunk.lines.map((line): PreviewRow => {
			const text = line.slice(1).replace(/\r$/, '')
			if (line.length >= CUT_ROW_CHARS && line.endsWith('…')) cutRow = true
			if (line.startsWith('-')) return { kind: 'remove', line: before++, text }
			if (line.startsWith('+')) {
				added.push(line.slice(1))
				return { kind: 'add', line: after++, text }
			}
			before++
			return { kind: 'context', line: after++, text }
		})
	})
	return { hunks: out, added: added.join('\n'), cutRow }
}

type ToolFacts = NonNullable<ProjectedToolCall['facts']>

/** The new file's text: its lines, with the last line's end where the size says it had one. */
function wholeText(lines: string, bytes: number | undefined): string | undefined {
	const size = new TextEncoder().encode(lines).length
	if (bytes === size + 1) return `${lines}\n`
	return bytes === size ? lines : undefined
}

function changeOf(tool: ProjectedToolCall, path: string): StepCode | undefined {
	const facts = tool.facts?.kind === 'edit' || tool.facts?.kind === 'write' ? tool.facts : undefined
	if (facts?.kind === 'edit' && facts.cell)
		return {
			kind: 'cell',
			path,
			title: CELL_TITLES[facts.cell.type],
			source: facts.cell.source,
			change: facts.cell.change,
			...(facts.cell.truncated ? { cut: true as const } : {}),
		}
	const view = tool.view.kind === 'diff' ? tool.view : undefined
	// A single edit's view is the very text it was asked to put in, so that is what copy gives. A
	// write records only the changed places of a file it wrote over: copy gives the whole content
	// the call asked to write, when that came with the call.
	const asked =
		view && tool.title === 'edit'
			? copyOf(view.after ?? '', view.before ?? '')
			: facts?.kind === 'write' && tool.written
				? copyOf(tool.written, '')
				: undefined
	if (facts?.hunks?.length) {
		const drawn = hunkRows(facts.hunks)
		// A new file is all added lines, so its one hunk is the whole of it.
		const whole =
			facts.kind === 'write' &&
			facts.operation === 'created' &&
			!facts.hunksTruncated &&
			!drawn.cutRow
		const copy =
			asked ?? (whole ? copyOf(wholeText(drawn.added, facts.bytes) ?? '', '') : undefined)
		return {
			kind: 'diff',
			path,
			hunks: drawn.hunks,
			numbered: true,
			...(copy ? { copy } : {}),
			...(facts.hunksTruncated ? { cut: true as const } : {}),
		}
	}
	if (!view || view.before === view.after) return undefined
	const preview = diffPreview(view.before, view.after, MAX_ROWS)
	if (!preview.rows.length) return undefined
	return {
		kind: 'diff',
		path,
		hunks: [preview.rows],
		numbered: false,
		...(asked ? { copy: asked } : {}),
		// A record whose rows were not carried over still says when it held only a part of them.
		...(facts?.hunksTruncated || (preview.rows.length >= MAX_ROWS && preview.total > MAX_ROWS)
			? { cut: true as const }
			: {}),
	}
}

/** A line of a file as the read tool hands it over: its number, an arrow, the line. */
const READ_LINE = /^ {0,6}(\d+)→(.*)$/

function readOf(tool: ProjectedToolCall, path: string): StepCode | undefined {
	if (tool.facts?.kind !== 'read' || tool.facts.binary || tool.facts.unchanged) return undefined
	if (tool.view.kind !== 'terminal') return undefined
	const rows: PreviewRow[] = []
	// A file with Windows line ends keeps the carriage return on every numbered line.
	for (const line of tool.view.output.split('\n')) {
		const found = READ_LINE.exec(line.replace(/\r$/, ''))
		if (!found) continue
		rows.push({ kind: 'context', line: Number(found[1]), text: found[2] ?? '' })
	}
	return rows.length
		? { kind: 'read', path, rows, ...(tool.outputClipped ? { cut: true as const } : {}) }
		: undefined
}

/**
 * The detail of a finished read or edit, or nothing when the call recorded none: its row then
 * behaves as a link to the file.
 */
export function stepCode(
	tool: ProjectedToolCall,
	kind: 'edit' | 'read',
	path: string,
): StepCode | undefined {
	return kind === 'edit' ? changeOf(tool, path) : readOf(tool, path)
}
