import type { SelectedLineRange } from '@pierre/diffs'
import {
	COMMENT_HEADING,
	MARKED_HEADING,
	PASSAGE_COMMENT_HEADING,
	PR_HEADING,
	QUOTE_HEADING,
	REFERENCE_BLOCK,
	markLines,
	terminalHeading,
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
	/**
	 * Which of the commented passages with these same words this is, from 0, so two places that say
	 * the same thing keep a comment each.
	 */
	nth?: number
	/** What was written on a pull request (`excerpt`); it has no path and no lines. */
	pr?: true
	/** What was selected (`excerpt`) in the terminal of this name; it has no path and no lines. */
	terminal?: string
	/** What the person wrote about these lines or this passage; it goes with them. */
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

/**
 * A terminal selection as it goes with a message: without the blank lines around it, the first
 * line's indentation kept. Nothing when only blanks were selected.
 */
export function terminalReference(selected: string, label: string): LineReference | undefined {
	const excerpt = selected
		.replace(/\r\n?/g, '\n')
		.replace(/^(?:[^\S\n]*\n)+/, '')
		.trimEnd()
	if (!excerpt) return undefined
	return {
		path: '',
		start: 0,
		end: 0,
		excerpt,
		terminal: label.replace(/\s+/g, ' ').trim(),
	}
}

/** Kept with the draft, so it is still marked as other people's words after a restart. */
export function prReference(written: string): LineReference {
	return { path: '', start: 0, end: 0, excerpt: written, pr: true }
}

export function liveReference(path: string, live: LiveKind): LineReference {
	return { path, start: 0, end: 0, excerpt: '', live }
}

/** The full path of a folder named from the project's root, in the separators the root is written in. */
export function inProjectPath(project: string, relative: string): string {
	const separator = project.includes('\\') ? '\\' : '/'
	// A file of an added folder is named the whole way and stands nowhere in the project's.
	if (/^(?:\/|[A-Za-z]:\/)/.test(relative))
		return relative.replace(/\/+$/, '').split('/').join(separator)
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
	const { path, start, end, side, live, quote, pr, terminal, excerpt } = reference
	if (terminal !== undefined) return terminal
	if (pr) return 'Pull request text'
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
	const { path, start, end, side, comparison, edit, live, quote, pr, terminal, excerpt, nth } =
		reference
	if (terminal !== undefined) return JSON.stringify(['terminal', terminal, excerpt])
	if (quote && nth !== undefined) return JSON.stringify(['comment', excerpt, nth])
	if (quote || pr) return JSON.stringify([pr ? 'pr' : 'quote', excerpt])
	return JSON.stringify(live ? [path, live] : [path, start, end, side, comparison, edit])
}

function formatReference(reference: LineReference) {
	const { path, start, end, excerpt, side, comparison, edit, live, quote, pr, note } = reference
	if (reference.terminal !== undefined)
		return `${terminalHeading(reference.terminal)}\n${markLines(excerpt)}`
	if (live) return formatLiveFile(live, path)
	if (pr) return `${PR_HEADING}\n${markLines(excerpt)}`
	// Every line marked, so nothing in the passage reads as the person's own words or ends it.
	if (quote) {
		if (note === undefined) return `${QUOTE_HEADING}\n${markLines(excerpt)}`
		// A comment may be left empty: the passage is marked and numbered all the same.
		if (!note) return `${MARKED_HEADING}\n${markLines(excerpt)}`
		return `${QUOTE_HEADING}\n${markLines(excerpt)}\n${PASSAGE_COMMENT_HEADING}\n${markLines(note)}`
	}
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
		const [
			,
			side,
			comparison,
			edit,
			path,
			start,
			end,
			,
			excerpt,
			note,
			heading,
			livePath,
			quoteHeading,
			quoted,
			passageNote,
			terminal,
			selected,
		] = match
		if (selected !== undefined) {
			references.push({
				path: '',
				start: 0,
				end: 0,
				excerpt: unmarkLines(selected),
				terminal: terminal ?? '',
			})
			previousEnd = match.index + match[0].length
			continue
		}
		if (quoted !== undefined) {
			references.push(
				quoteHeading === PR_HEADING
					? prReference(unmarkLines(quoted))
					: {
							path: '',
							start: 0,
							end: 0,
							excerpt: unmarkLines(quoted),
							quote: true,
							...(quoteHeading === MARKED_HEADING && { note: '' }),
							...(passageNote !== undefined && { note: unmarkLines(passageNote) }),
						},
			)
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
	if (previousEnd !== draft.length) return { text: draft, references: [] }
	// Commented passages are told apart by their order among those with the same words.
	const seen = new Map<string, number>()
	for (const reference of references) {
		if (!reference.quote || reference.note === undefined) continue
		reference.nth = seen.get(reference.excerpt) ?? 0
		seen.set(reference.excerpt, reference.nth + 1)
	}
	return { text, references }
}

/**
 * The draft with this reference at its end, where it is now if it was in it already. Nothing where it is
 * in the message with a comment: that one stays, comment and all.
 */
export function withReference(draft: string, reference: LineReference): string | undefined {
	const { text, references } = readReferenceDraft(draft)
	const key = referenceKey(reference)
	const commented = references.some(
		(item) =>
			item.note !== undefined &&
			(referenceKey(item) === key ||
				(reference.quote && item.quote && item.excerpt === reference.excerpt)),
	)
	if (commented) return undefined
	return formatReferenceDraft(text, [
		...references.filter((item) => referenceKey(item) !== key),
		reference,
	])
}
