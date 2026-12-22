import type { SelectedLineRange } from '@pierre/diffs'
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
}

export function liveReference(path: string, live: LiveKind): LineReference {
	return { path, start: 0, end: 0, excerpt: '', live }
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

export function referenceLabel({ path, start, end, side, live }: LineReference): string {
	if (live) {
		const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
		return live === 'folder' ? `${name}/` : name
	}
	return `${path}:${start}-${end}${side ? ` (${side})` : ''}`
}

export function referenceKey(reference: LineReference): string {
	const { path, start, end, side, comparison, edit, live } = reference
	return JSON.stringify(live ? [path, live] : [path, start, end, side, comparison, edit])
}

function formatReference(reference: LineReference) {
	const { path, start, end, excerpt, side, comparison, edit, live } = reference
	if (live) return formatLiveFile(live, path)
	let longest = 2
	for (const [run] of excerpt.matchAll(/`+/g)) longest = Math.max(longest, run.length)
	const fence = '`'.repeat(longest + 1)
	const title = side
		? `Diff excerpt (${side}, ${comparison}${edit === undefined ? '' : `, edit ${edit + 1}`})`
		: 'File excerpt'
	return `${title}\n${path}:${start}-${end}\n${fence}\n${excerpt}\n${fence}`
}

/** The stored draft is also the prompt, so queueing and restoring a send use the same text. */
export function formatReferenceDraft(text: string, references: readonly LineReference[]): string {
	return [...(text ? [text] : []), ...references.map(formatReference)].join('\n\n')
}

const EXCERPT = String.raw`(?:File excerpt|Diff excerpt \((old|new), ([^\n]+?)(?:, edit ([1-9]\d*))?\))\n([^\n]+):([1-9]\d*)-([1-9]\d*)\n(\u0060{3,})\n([\s\S]*?)\n\7`
const BLOCK = new RegExp(
	String.raw`(?:^|\n\n)(?:${EXCERPT}|(${LIVE_HEADINGS.file}|${LIVE_HEADINGS.folder})\n([^\n]+))(?=\n\n|$)`,
	'g',
)

export function readReferenceDraft(draft: string): { text: string; references: LineReference[] } {
	const references: LineReference[] = []
	let text = draft
	let previousEnd = -1
	for (const match of draft.matchAll(BLOCK)) {
		if (match.index !== previousEnd) {
			text = draft.slice(0, match.index)
			references.length = 0
		}
		const [, side, comparison, edit, path, start, end, , excerpt, heading, livePath] = match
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
		})
		previousEnd = match.index + match[0].length
	}
	return previousEnd === draft.length ? { text, references } : { text: draft, references: [] }
}
