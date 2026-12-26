import type { ReactNode } from 'react'
import { PROJECT_SEARCH_QUERY_MAX } from '../shared/project-search-limits.js'
import type { ProjectTextMatch } from '../shared/protocol.js'
import type { CommandPaletteItem } from './command-palette.js'
import { directoryOf } from './file-panel/file-search.js'
import { baseNameOf } from './file-panel/project-refs.js'
import { FileTextIcon } from './icons.js'
import type { ProjectSearch } from './use-project-search.js'

export type SearchScope = 'all' | 'files' | 'text'
export const SEARCH_SCOPES: readonly { id: SearchScope; label: string }[] = [
	{ id: 'all', label: 'All' },
	{ id: 'files', label: 'Files' },
	{ id: 'text', label: 'Text' },
]

/** How many of each the "All" scope lists before the scope of its own is the place to look. */
const IN_ALL = 5

/** A matching line with what matched marked in it. */
function marked({ preview, ranges }: ProjectTextMatch): ReactNode {
	const parts: ReactNode[] = []
	let at = 0
	for (const [start, end] of ranges) {
		if (start < at) continue
		parts.push(preview.slice(at, start), <mark key={start}>{preview.slice(start, end)}</mark>)
		at = end
	}
	parts.push(preview.slice(at))
	return <span className="command-palette-line">{parts}</span>
}

/** The project's files and lines as groups of the search window, after its own. */
export function projectSearchGroups(
	search: ProjectSearch,
	scope: SearchScope,
	query: string,
): { label: string; items: CommandPaletteItem[] }[] {
	if (!query.trim()) return []
	const groups: { label: string; items: CommandPaletteItem[] }[] = []
	const files = scope === 'text' ? [] : (search.files ?? [])
	if (files.length)
		groups.push({
			label: 'Files',
			items: files.slice(0, scope === 'all' ? IN_ALL : undefined).map((hit) => ({
				id: `file:${hit.path}`,
				label: baseNameOf(hit.path),
				group: 'Files',
				meta: directoryOf(hit.path) || undefined,
				icon: <FileTextIcon aria-hidden="true" />,
				title: hit.path,
				name: hit.path,
				matched: true,
				onAction: () => search.openFile(hit.path),
			})),
		})
	const matches =
		scope !== 'files' && search.text.status === 'done' ? search.text.result.matches : []
	if (matches.length) {
		const shown = matches.slice(0, scope === 'all' ? IN_ALL : undefined)
		// A name two listed files share is told apart by their folders.
		const paths = new Map<string, Set<string>>()
		for (const match of shown) {
			const name = baseNameOf(match.path)
			paths.set(name, (paths.get(name) ?? new Set()).add(match.path))
		}
		groups.push({
			label: 'Text',
			items: shown.map((match) => {
				const name = baseNameOf(match.path)
				return {
					id: `text:${match.line}:${match.path}`,
					label: match.preview,
					content: marked(match),
					group: 'Text',
					meta: (paths.get(name)?.size ?? 0) > 1 ? match.path : name,
					tail: `:${match.line}`,
					title: `${match.path}:${match.line}`,
					name: `${match.path}:${match.line}`,
					matched: true,
					onAction: () => search.openLine(match),
				}
			}),
		})
	}
	return groups
}

/** Why the list is empty, where the files are what the person is waiting for. */
export function projectSearchMessage(
	search: ProjectSearch,
	scope: SearchScope,
	query: string,
): { text: string; failed?: boolean } | undefined {
	const typed = query.trim()
	const unable = { text: 'Unable to search files. Try again', failed: true }
	if (scope === 'all')
		return typed && search.text.status === 'searching' ? { text: 'Searching…' } : undefined
	if (!typed) return { text: 'Type to search files' }
	if (scope === 'files') {
		if (search.filesFailed) return unable
		return { text: search.files ? 'No matching files' : 'Searching…' }
	}
	if (query.length > PROJECT_SEARCH_QUERY_MAX)
		return { text: `Use a single line with at most ${PROJECT_SEARCH_QUERY_MAX} characters` }
	if (search.text.status === 'failed') return unable
	return { text: search.text.status === 'done' ? 'No matches' : 'Searching…' }
}

/** What a list of lines leaves out. */
export function projectSearchNote(search: ProjectSearch, scope: SearchScope): string | undefined {
	const large = 'Very large project: only part of it is searched.'
	const unread = 'Some files could not be searched'
	if (scope === 'files') return search.filesPartial ? large : undefined
	// Beside the conversations only what was missed is said.
	if (scope === 'all') {
		const { text } = search
		if (text.status === 'failed' || (text.status === 'done' && text.result.partial)) return unread
		return search.filesFailed ? unread : search.filesPartial ? large : undefined
	}
	if (search.text.status !== 'done') return undefined
	const { limited, partial, matches } = search.text.result
	return (
		[limited ? `Showing first ${matches.length} matching lines` : '', partial ? unread : '']
			.filter(Boolean)
			.join('. ') || undefined
	)
}
