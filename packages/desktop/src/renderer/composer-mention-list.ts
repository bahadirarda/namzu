import {
	type FileHit,
	type PreparedIndex,
	directoryOf,
	searchFiles,
} from './file-panel/file-search.js'
import { baseNameOf } from './file-panel/project-refs.js'

/** The project's file list as the "@" menu keeps it: waiting, failed, or read. */
export type MentionIndex =
	| { state: 'loading' }
	| { state: 'failed' }
	| {
			state: 'ready'
			index: PreparedIndex
			truncated: boolean
			/** For a name from an added folder: the whole path that is written into the box. */
			whole?: ReadonlyMap<string, string>
	  }

export interface MentionRow {
	/** A folder's path ends in "/". */
	path: string
	name: string
	directory: string
	folder: boolean
	/** The path's runs, with the matched letters marked, so the name can draw them strong. */
	segments: FileHit['segments']
	/** Set on a row that is not a file; its `path` is what is written after the "@". */
	kind?: 'agent' | 'plugin' | 'skill' | 'conversation'
	/** The line drawn after the name of such a row. */
	detail?: string
}

export type MentionList =
	| { kind: 'closed' }
	| { kind: 'loading' }
	| { kind: 'rows'; rows: MentionRow[]; note?: string }

/** The empty query lists this many paths. */
export const MENTION_EMPTY_LIMIT = 8

const TRUNCATED_NOTE = 'Showing part of a large project; type more to narrow'

const depthOf = (path: string) => {
	let depth = 0
	for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) depth += 1
	return depth
}

/**
 * The files and folders as the one list the "@" menu searches, a folder with "/" after its name.
 * Both arrive nearer ones first, and stay so: at one depth the folders lead, as in the file tree.
 */
export function mentionPaths(files: readonly string[], folders: readonly string[] = []): string[] {
	const out: string[] = []
	let next = 0
	for (const file of files) {
		const depth = depthOf(file)
		for (; next < folders.length && depthOf(folders[next] as string) <= depth; next++)
			out.push(`${folders[next]}/`)
		out.push(file)
	}
	for (; next < folders.length; next++) out.push(`${folders[next]}/`)
	return out
}

/**
 * The list with the added folders in it. A file of one is searched and shown under the folder's
 * name, and written into the box by its whole path. The project's own come first; a name both
 * have is the project's, and the added one is then searched by its whole path.
 */
export function mentionNames(found: {
	paths: readonly string[]
	folders?: readonly string[]
	added?: readonly {
		path: string
		label: string
		paths: readonly string[]
		folders: readonly string[]
	}[]
}): { paths: string[]; whole?: Map<string, string> } {
	const paths = mentionPaths(found.paths, found.folders)
	if (!found.added?.length) return { paths }
	const taken = new Set(paths)
	const whole = new Map<string, string>()
	for (const folder of found.added) {
		const names = mentionPaths(folder.paths, folder.folders)
		for (const name of ['', ...names]) {
			const real = `${folder.path}/${name}`
			const short = `${folder.label}/${name}`
			const shown = taken.has(short) ? real : short
			if (shown !== real) whole.set(shown, real)
			taken.add(shown)
			paths.push(shown)
		}
	}
	return { paths, whole }
}

/**
 * What stands before anything is typed: the nearest folders and files, half the rows each, and one
 * kind takes the rows the other leaves empty.
 */
function firstPaths(paths: readonly string[]): FileHit[] {
	const folders: string[] = []
	const files: string[] = []
	for (const path of paths) {
		const kind = path.endsWith('/') ? folders : files
		if (kind.length < MENTION_EMPTY_LIMIT) kind.push(path)
		if (folders.length === MENTION_EMPTY_LIMIT && files.length === MENTION_EMPTY_LIMIT) break
	}
	const kept = folders.slice(
		0,
		Math.max(MENTION_EMPTY_LIMIT / 2, MENTION_EMPTY_LIMIT - files.length),
	)
	return [...kept, ...files.slice(0, MENTION_EMPTY_LIMIT - kept.length)].map((path) => ({
		path,
		segments: [{ text: path, match: false }],
	}))
}

/**
 * What the "@" menu shows. A failed read opens nothing, because a menu that only says it failed
 * offers no action, and a query that matches nothing closes it as well.
 */
export function mentionList(index: MentionIndex, query: string): MentionList {
	if (index.state === 'failed') return { kind: 'closed' }
	if (index.state === 'loading') return { kind: 'loading' }
	const hits = query.trim() ? searchFiles(index.index, query) : firstPaths(index.index.paths)
	if (hits.length === 0) return { kind: 'closed' }
	return {
		kind: 'rows',
		rows: hits.map((hit) => {
			const folder = hit.path.endsWith('/')
			const path = folder ? hit.path.slice(0, -1) : hit.path
			return {
				path: index.whole?.get(hit.path) ?? hit.path,
				name: folder ? `${baseNameOf(path)}/` : baseNameOf(path),
				directory: directoryOf(path),
				folder,
				segments: hit.segments,
			}
		}),
		...(index.truncated ? { note: TRUNCATED_NOTE } : {}),
	}
}

/** The matched letters that fall inside the file's name, for the strong weight; the rest of the path is the folder. */
export function nameSegments(row: MentionRow): FileHit['segments'] {
	const folderLength = row.directory.length === 0 ? 0 : row.directory.length + 1
	const out: FileHit['segments'] = []
	let seen = 0
	for (const segment of row.segments) {
		const start = seen
		seen += segment.text.length
		if (seen <= folderLength) continue
		const text = segment.text.slice(Math.max(0, folderLength - start))
		if (text) out.push({ text, match: segment.match })
	}
	return out
}
