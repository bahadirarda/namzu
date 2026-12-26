/**
 * The lines of a project's own files that hold a typed text, for the search window. It reads only
 * what the Files pane lists (ignore rules applied by the walk that named the paths) and only what
 * that pane can show: text up to its size. Nothing in a file runs; it is read and compared.
 */

import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { documentFormatOf } from '../shared/document-preview-protocol.js'
import {
	PROJECT_SEARCH_MAX_MATCHES,
	PROJECT_SEARCH_QUERY_MAX,
} from '../shared/project-search-limits.js'
import type { ProjectTextMatch, ProjectTextSearch } from '../shared/protocol.js'
import { TEXT_MAX_BYTES } from './project-files.js'

/** A search that runs longer answers with what it found, and says it is not everything. */
export const TEXT_SEARCH_BUDGET_MS = 10_000
const PARALLEL_READS = 8
const PREVIEW_MAX = 200
const PREVIEW_LEAD = 40
const RANGES_MAX = 32

const caseFold = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value)

/** Literal text; a capital letter in it asks for the same capitals, none asks for any. */
export function searchPattern(query: string): RegExp {
	return new RegExp(
		query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
		/\p{Uppercase}/u.test(query) ? 'gu' : 'giu',
	)
}

/** One line cut to a readable length around its first match, with the matches inside the cut. */
function previewLine(line: string, pattern: RegExp): Pick<ProjectTextMatch, 'preview' | 'ranges'> {
	const found: [number, number][] = []
	pattern.lastIndex = 0
	for (let hit = pattern.exec(line); hit && found.length < RANGES_MAX; hit = pattern.exec(line))
		found.push([hit.index, hit.index + hit[0].length])
	const first = found[0]?.[0] ?? 0
	const indent = line.length - line.trimStart().length
	let from = first - indent > PREVIEW_LEAD * 2 ? first - PREVIEW_LEAD : Math.min(indent, first)
	// Never half of a character that takes two units.
	if (from > 0 && /[\uDC00-\uDFFF]/.test(line.charAt(from))) from--
	let to = Math.min(line.length, from + PREVIEW_MAX)
	if (to < line.length && /[\uD800-\uDBFF]/.test(line.charAt(to - 1))) to--
	const lead = from > indent ? '…' : ''
	const preview = `${lead}${line.slice(from, to).trimEnd()}${to < line.length ? '…' : ''}`
	const shift = lead.length - from
	return {
		preview,
		ranges: found
			.filter(([start]) => start < to)
			.map(([start, end]) => [start + shift, Math.min(end, to) + shift]),
	}
}

interface FileHits {
	matches: ProjectTextMatch[]
	/** The file was not looked into: too large to show, or it could not be read. */
	unread: boolean
}

const NOTHING: FileHits = { matches: [], unread: false }
const UNREAD: FileHits = { matches: [], unread: true }

async function searchFile(root: string, path: string, pattern: RegExp): Promise<FileHits> {
	// A file the pane draws as a document has no line of text to open at, even where its bytes read
	// as text. A table has its source beside it.
	const drawn = documentFormatOf(path)
	if (drawn && drawn !== 'csv') return NOTHING
	const absolute = join(root, ...path.split('/'))
	try {
		// A link anywhere on the way is not followed: what it names is searched under its own path,
		// and a link that names something ignored or outside stays unread.
		if (caseFold(await realpath(absolute)) !== caseFold(absolute)) return NOTHING
		const handle = await open(
			absolute,
			constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0),
		)
		try {
			const info = await handle.stat()
			if (!info.isFile()) return NOTHING
			// A folder on the way may have been swapped for a link since the look above.
			if (caseFold(await realpath(absolute)) !== caseFold(absolute)) return NOTHING
			const now = await stat(absolute)
			if (now.ino !== info.ino || now.dev !== info.dev) return NOTHING
			if (info.size > TEXT_MAX_BYTES) return UNREAD
			const bytes = Buffer.alloc(info.size)
			let filled = 0
			while (filled < bytes.length) {
				const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled)
				if (bytesRead === 0) break
				filled += bytesRead
			}
			const data = bytes.subarray(0, filled)
			if (data.includes(0)) return NOTHING
			let text: string
			try {
				text = new TextDecoder('utf-8', { fatal: true }).decode(data)
			} catch {
				return NOTHING
			}
			pattern.lastIndex = 0
			if (!pattern.test(text)) return NOTHING
			const matches: ProjectTextMatch[] = []
			const lines = text.split('\n')
			for (let index = 0; index < lines.length; index++) {
				const line = (lines[index] as string).replace(/\r$/, '')
				pattern.lastIndex = 0
				if (!pattern.test(line)) continue
				matches.push({ path, line: index + 1, ...previewLine(line, pattern) })
				if (matches.length > PROJECT_SEARCH_MAX_MATCHES) break
			}
			return { matches, unread: false }
		} finally {
			await handle.close()
		}
	} catch (error) {
		// A file that went away since it was listed has nothing to say.
		const code = (error as NodeJS.ErrnoException).code
		return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' ? NOTHING : UNREAD
	}
}

/**
 * Matching lines of `paths` under `root` (a resolved folder), in the order of `paths`. `signal`
 * ends a search nobody waits for any more.
 */
export async function searchProjectText(
	root: string,
	paths: readonly string[],
	query: string,
	options: { signal?: AbortSignal; truncated?: boolean; now?: () => number } = {},
): Promise<ProjectTextSearch> {
	const now = options.now ?? Date.now
	const empty: ProjectTextSearch = { matches: [], limited: false, partial: false }
	if (!query || query.length > PROJECT_SEARCH_QUERY_MAX || /[\r\n]/.test(query)) return empty
	const pattern = searchPattern(query)
	const started = now()
	const matches: ProjectTextMatch[] = []
	let partial = Boolean(options.truncated)
	for (let next = 0; next < paths.length; next += PARALLEL_READS) {
		if (options.signal?.aborted) return empty
		if (now() - started > TEXT_SEARCH_BUDGET_MS) {
			partial = true
			break
		}
		// Each read gets its own pattern: a shared one keeps its place between two files.
		const batch = await Promise.all(
			paths
				.slice(next, next + PARALLEL_READS)
				.map((path) => searchFile(root, path, new RegExp(pattern))),
		)
		for (const file of batch) {
			if (file.unread) partial = true
			matches.push(...file.matches)
		}
		if (matches.length > PROJECT_SEARCH_MAX_MATCHES) break
	}
	return {
		matches: matches.slice(0, PROJECT_SEARCH_MAX_MATCHES),
		limited: matches.length > PROJECT_SEARCH_MAX_MATCHES,
		partial,
	}
}
