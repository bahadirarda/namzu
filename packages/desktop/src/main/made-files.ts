import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isMadeFileKind } from '../shared/output-files.js'

/**
 * Finding the files a turn made by running something (a command, a script, a tool) rather than by
 * writing them through the edit tools. The folder is listed before and after the turn, and a
 * result-kind file that is new or changed is a made file. The walk is bounded in depth, in files
 * and in time, and never enters a folder that holds tools' own working data.
 */

export interface FileStamp {
	size: number
	modified: number
}
export type FolderSnapshot = Map<string, FileStamp>

export interface MadeFile {
	/** Absolute path. */
	path: string
	size: number
	modified: number
}

const SKIPPED = new Set([
	'node_modules',
	'dist',
	'build',
	'out',
	'target',
	'coverage',
	'vendor',
	'__pycache__',
	'venv',
	'env',
])
export const MAX_DEPTH = 6
export const MAX_ENTRIES = 4000

export interface FolderReader {
	list(dir: string): Promise<{ name: string; directory: boolean; file: boolean }[]>
	stat(path: string): Promise<FileStamp | undefined>
}

export const systemFolderReader: FolderReader = {
	async list(dir) {
		const entries = await readdir(dir, { withFileTypes: true })
		return entries.map((entry) => ({
			name: entry.name,
			directory: entry.isDirectory(),
			file: entry.isFile(),
		}))
	},
	async stat(path) {
		try {
			const info = await stat(path)
			return { size: info.size, modified: info.mtimeMs }
		} catch {
			return undefined
		}
	},
}

export const MAX_FOLDERS = 2000
/** A file system stamps times coarsely; a file this close before the turn began still counts. */
export const START_SLACK_MS = 2000

export interface FolderScan {
	files: FolderSnapshot
	/** False when a limit cut the walk short, so the list may miss files. */
	complete: boolean
}

/**
 * Result-kind files under `root`, with their size and time. Anything unreadable is skipped. Only
 * result files count toward the file limit, and names are walked in sorted order so two walks of
 * the same folder cut at the same place.
 */
export async function scanFolder(
	root: string,
	reader: FolderReader = systemFolderReader,
	limits: { depth?: number; entries?: number; folders?: number } = {},
): Promise<FolderScan> {
	const maxDepth = limits.depth ?? MAX_DEPTH
	const maxEntries = limits.entries ?? MAX_ENTRIES
	const maxFolders = limits.folders ?? MAX_FOLDERS
	const found: FolderSnapshot = new Map()
	let folders = 0
	let complete = true
	const walk = async (dir: string, depth: number): Promise<void> => {
		if (!complete) return
		if (folders >= maxFolders) {
			complete = false
			return
		}
		folders += 1
		let entries: Awaited<ReturnType<FolderReader['list']>>
		try {
			entries = await reader.list(dir)
		} catch {
			return
		}
		entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
		for (const entry of entries) {
			if (!complete) return
			// A folder or file that starts with a dot is the tool's own (.git, caches, settings).
			if (entry.name.startsWith('.')) continue
			const path = join(dir, entry.name)
			if (entry.directory) {
				if (depth < maxDepth && !SKIPPED.has(entry.name)) await walk(path, depth + 1)
			} else if (entry.file && isMadeFileKind(entry.name)) {
				if (found.size >= maxEntries) {
					complete = false
					return
				}
				const stamp = await reader.stat(path)
				if (stamp) found.set(path, stamp)
			}
		}
	}
	await walk(root, 0)
	return { files: found, complete }
}

/** `scanFolder(...).files`, for a caller that does not care whether the walk was cut short. */
export async function snapshotFolder(
	root: string,
	reader: FolderReader = systemFolderReader,
	limits: { depth?: number; entries?: number; folders?: number } = {},
): Promise<FolderSnapshot> {
	return (await scanFolder(root, reader, limits)).files
}

/** Files whose time falls inside the turn: written at or after it began. */
export function madeSince(files: FolderSnapshot, startedAt: number): MadeFile[] {
	const made: MadeFile[] = []
	for (const [path, stamp] of files)
		if (stamp.modified >= startedAt - START_SLACK_MS)
			made.push({ path, size: stamp.size, modified: stamp.modified })
	return made.sort((a, b) => a.modified - b.modified || a.path.localeCompare(b.path))
}

/** Files in `after` that `before` did not have, or has with another size or time. */
export function madeBetween(before: FolderSnapshot, after: FolderSnapshot): MadeFile[] {
	const made: MadeFile[] = []
	for (const [path, stamp] of after) {
		const old = before.get(path)
		if (old && old.size === stamp.size && old.modified === stamp.modified) continue
		made.push({ path, size: stamp.size, modified: stamp.modified })
	}
	return made.sort((a, b) => a.modified - b.modified || a.path.localeCompare(b.path))
}

const MAX_REPORTED = 24
// Not preceded by a name character, a dot or a colon, so a URL ("https://host/a.pdf") or a relative
// path ("./a/b.xlsx") is not read as an absolute one; a network share is dropped below.
const ABSOLUTE = /(?<![\w:./\\~-])(?:[A-Za-z]:[\\/]|\/)[^\s"'`<>|*?:;,()[\]{}]+/g
const BARE_NAME = /[\w.-]+\.[A-Za-z0-9]{2,5}\b/g
/** Where an absolute path may begin inside a line; never a network share. */
const PATH_START = /(?<![\w:./\\~-])(?:[A-Za-z]:[\\/]|\/(?![\\/]))/g
/** Where a file's name may end: its extension, then nothing more of a word. */
const NAME_END = /\.[A-Za-z0-9]{2,8}(?=$|[\s"'`),;:\]}]|\.(?:\s|$))/g
/** A line longer than this is data, not the place of a file. */
const MAX_LINE = 1024

/**
 * Result files at absolute paths that hold spaces, quoted or printed to the end of a line or before
 * more words. Where such a path ends cannot be told from the text, so every ending that names a
 * result file is offered; the caller looks each one up, and only a real file counts.
 */
function spacedCandidates(texts: readonly string[]): string[] {
	const found = new Set<string>()
	for (const text of texts) {
		for (const raw of text.split(/\r?\n/)) {
			if (raw.length > MAX_LINE || !raw.includes(' ')) continue
			// A shell writes a space in a path as `\ `.
			for (const line of raw.replace(/\\ /g, ' ').split(/["`<>|*?]/)) {
				for (const start of line.matchAll(PATH_START)) {
					const rest = line.slice(start.index)
					for (const end of rest.matchAll(NAME_END)) {
						const path = rest.slice(0, end.index + end[0].length)
						if (path.includes(' ') && isMadeFileKind(path)) found.add(path)
						if (found.size >= MAX_REPORTED) return [...found]
					}
				}
			}
		}
	}
	return [...found]
}

/**
 * Places a command's own text names: the absolute paths it printed or ran. A result file one of
 * them names, or a bare result-file name found beside a printed folder, is where a turn may have
 * left what it made outside the work folder. The caller checks each on disk against the turn's time.
 */
export function reportedCandidates(texts: readonly string[]): string[] {
	const folders = new Set<string>()
	const files = new Set<string>()
	const names = new Set<string>()
	for (const text of texts) {
		for (const match of text.match(ABSOLUTE) ?? []) {
			const path = match.replace(/[.\\/]+$/, '')
			// A network share (`//host/x`) is never looked at: a lookup would reach out to that machine.
			if (/^[\\/]{2}/.test(path)) continue
			if (isMadeFileKind(path)) files.add(path)
			else folders.add(path)
			const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
			if (slash > 0) folders.add(path.slice(0, slash))
		}
		for (const match of text.match(BARE_NAME) ?? []) if (isMadeFileKind(match)) names.add(match)
	}
	for (const path of files) {
		const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
		const base = path.slice(slash + 1)
		names.delete(base)
	}
	const found = [...files]
	for (const folder of [...folders].slice(0, 8)) {
		const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/'
		for (const name of names) found.push(`${folder}${sep}${name}`)
	}
	return [...new Set([...spacedCandidates(texts), ...found.slice(0, MAX_REPORTED)])]
}
