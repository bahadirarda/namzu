import type { SelectedLineRange } from '@pierre/diffs'
import {
	COMMENT_HEADING,
	QUOTE_HEADING,
	REFERENCE_BLOCK,
	markLines,
	unmarkLines,
} from '../shared/composed-message.js'
import { LIVE_HEADINGS, type LiveKind, formatLiveFile } from '../shared/live-file-reference.js'

export type LineReference = {
	path: string
	start: number
	end: number
	excerpt: string
	side?: 'old' | 'new'
	comparison?: string
	edit?: number
	/** The whole file or folder, named by its path (`path`); it has no lines and no excerpt. */
	live?: LiveKind
	/** A passage of an earlier message (`excerpt`), quoted; it has no path and no lines. */
	quote?: true
	/** What the person wrote about these lines; it goes with them. */
	note?: string
}

/** The most of one comment, and the most comments one message takes. */
export const NOTE_LIMIT = 2_000
export const COMMENT_LIMIT = 30

/** The most of a selection one quote carries. */
export const QUOTE_LIMIT = 2_000
export const QUOTE_SHORTENED = '\n… (shortened)'

export function quoteReference(selected: string): LineReference {
	const text = selected.replace(/\r\n?/g, '\n').trim()
	const excerpt =
		text.length > QUOTE_LIMIT
			? // Never half of a character that takes two units.
				`${text
					.slice(0, QUOTE_LIMIT)
					.replace(/[\uD800-\uDBFF]$/, '')
					.trimEnd()}${QUOTE_SHORTENED}`
			: text
	return { path: '', start: 0, end: 0, excerpt, quote: true }
}

export function liveReference(path: string, live: LiveKind): LineReference {
	return { path, start: 0, end: 0, excerpt: '', live }
}

/** The full path of a folder named from the project's root, in the separators the root is written in. */
export function inProjectPath(project: string, relative: string): string {
	const separator = project.includes('\\') ? '\\' : '/'
	return [project.replace(/[\\/]+$/, ''), ...relative.split('/').filter(Boolean)].join(separator)
}

/** `path` as the files pane takes it, when it is inside the project's folder. */
export function relativeToProject(path: string, project: string | undefined): string | undefined {
	if (!project || !path.startsWith(project)) return undefined
	const rest = path.slice(project.length)
	return /^[\\/]./.test(rest) ? rest.slice(1).replaceAll('\\', '/') : undefined
}

export function lineReference(
	path: string,
	text: string,
	range: SelectedLineRange,
	diff?: { comparison: string; edit?: number },
): LineReference | undefined {
	if (/[\r\n]/.test(path) || (range.endSide && range.endSide !== range.side)) return
	const start = Math.min(range.start, range.end)
	const end = Math.max(range.start, range.end)
	const lines = text.split(/\r?\n/)
	if (start < 1 || end > lines.length || (diff && !range.side)) return
	const excerpt = lines.slice(start - 1, Math.min(end, start + 19)).join('\n')
	return {
		path,
		start,
		end,
		excerpt: end - start >= 20 ? `${excerpt}\n… (selection truncated)` : excerpt,
		...(diff && { ...diff, side: range.side === 'deletions' ? 'old' : 'new' }),
	}
}

export function referenceRange(reference: LineReference): SelectedLineRange {
	return {
		start: reference.start,
		end: reference.end,
		side:
			reference.side === 'old' ? 'deletions' : reference.side === 'new' ? 'additions' : undefined,
	}
}

export function referenceLabel(reference: LineReference): string {
	const { path, start, end, side, live, quote, excerpt } = reference
	if (quote) {
		const words = excerpt.replace(/\s+/g, ' ')
		return `“${words.length > 40 ? `${words.slice(0, 39)}…` : words}”`
	}
	if (live) {
		const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
		return live === 'folder' ? `${name}/` : name
	}
	return `${path}:${start}-${end}${side ? ` (${side})` : ''}`
}

export function referenceKey(reference: LineReference): string {
	const { path, start, end, side, comparison, edit, live, quote, excerpt } = reference
	if (quote) return JSON.stringify(['quote', excerpt])
	return JSON.stringify(live ? [path, live] : [path, start, end, side, comparison, edit])
}

function formatReference(reference: LineReference) {
	const { path, start, end, excerpt, side, comparison, edit, live, quote, note } = reference
	if (live) return formatLiveFile(live, path)
	// Every line marked, so nothing in the passage reads as the person's own words or ends it.
	if (quote) return `${QUOTE_HEADING}\n${markLines(excerpt)}`
	let longest = 2
	for (const [run] of excerpt.matchAll(/`+/g)) longest = Math.max(longest, run.length)
	const fence = '`'.repeat(longest + 1)
	const title = side
		? `Diff excerpt (${side}, ${comparison}${edit === undefined ? '' : `, edit ${edit + 1}`})`
		: 'File excerpt'
	const comment = note ? `\n${COMMENT_HEADING}\n${markLines(note)}` : ''
	return `${title}\n${path}:${start}-${end}\n${fence}\n${excerpt}\n${fence}${comment}`
}

/** The stored draft is also the prompt, so queueing and restoring a send use the same text. */
export function formatReferenceDraft(text: string, references: readonly LineReference[]): string {
	return [...(text ? [text] : []), ...references.map(formatReference)].join('\n\n')
}

export function readReferenceDraft(draft: string): { text: string; references: LineReference[] } {
	const references: LineReference[] = []
	let text = draft
	let previousEnd = -1
	for (const match of draft.matchAll(REFERENCE_BLOCK)) {
		if (match.index !== previousEnd) {
			text = draft.slice(0, match.index)
			references.length = 0
		}
		const [, side, comparison, edit, path, start, end, , excerpt, note, heading, livePath, quoted] =
			match
		if (quoted !== undefined) {
			references.push({
				path: '',
				start: 0,
				end: 0,
				excerpt: unmarkLines(quoted),
				quote: true,
			})
			previousEnd = match.index + match[0].length
			continue
		}
		if (heading !== undefined) {
			references.push(
				liveReference(livePath ?? '', heading === LIVE_HEADINGS.folder ? 'folder' : 'file'),
			)
			previousEnd = match.index + match[0].length
			continue
		}
		references.push({
			path,
			start: Number(start),
			end: Number(end),
			excerpt,
			...(side && { side: side === 'old' ? 'old' : 'new', comparison }),
			...(edit && { edit: Number(edit) - 1 }),
			...(note !== undefined && { note: unmarkLines(note) }),
		})
		previousEnd = match.index + match[0].length
	}
	return previousEnd === draft.length ? { text, references } : { text: draft, references: [] }
}
