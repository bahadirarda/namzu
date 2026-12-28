/**
 * The folders added to a project beside its own, as the Files pane, "@" and Changes name them. A
 * file of the project's own folder is named by its path inside it; a file of an added folder by its
 * whole path, with `/` between the parts, so the two are never told apart by guessing.
 */
import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, relative, sep } from 'node:path'

export interface AddedFolder {
	/** The real folder, written with `/`: the name its files are listed under. */
	readonly path: string
	/** The real folder as this computer writes it, for reading it. */
	readonly real: string
	/** The folder as the person reads it: the home folder is `~`. */
	readonly shown: string
	/** Its name, with its parent's when another added folder is called the same. */
	readonly label: string
	/** Other ways a path in it may be written. */
	readonly spellings: readonly string[]
}

const slashed = (path: string) => (process.platform === 'win32' ? path.replaceAll('\\', '/') : path)

/** Without a separator at its end, except where that is the whole path. */
const trimmed = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)

const folded = (path: string) => (process.platform === 'win32' ? path.toLowerCase() : path)

const contains = (outer: string, inner: string): boolean => {
	const path = relative(outer, inner)
	return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
}

export function shownFolder(path: string, home = homedir()): string {
	const own = trimmed(slashed(home))
	if (own.length > 1 && (path === own || path.startsWith(`${own}/`)))
		return `~${path.slice(own.length)}`
	return path
}

/**
 * The added folders that exist and are not already inside the project's own (`main`, in any of its
 * spellings), each once. The engine leaves out the same ones.
 */
export async function addedFolders(
	main: readonly string[],
	folders: readonly string[],
): Promise<AddedFolder[]> {
	if (folders.length === 0) return []
	const own = await Promise.all(main.map((path) => realpath(path).catch(() => path)))
	const found: { real: string; asked: string }[] = []
	for (const asked of folders) {
		if (!isAbsolute(asked)) continue
		try {
			const real = await realpath(asked)
			if (!(await stat(real)).isDirectory()) continue
			if (own.some((path) => contains(path, real))) continue
			if (!found.some((item) => item.real === real)) found.push({ real, asked })
		} catch {
			// A folder that is gone lists nothing until it is back.
		}
	}
	return found.map(({ real, asked }) => {
		const path = trimmed(slashed(real))
		const name = basename(real) || path
		const clashes = found.filter((item) => basename(item.real) === basename(real)).length > 1
		return {
			path,
			real,
			shown: shownFolder(path),
			label: clashes ? `${basename(dirname(real))}/${name}` : name,
			spellings: [...new Set([path, trimmed(slashed(asked))])],
		}
	})
}

/**
 * The added folder a path names and the path inside it; undefined for anything else, a path of the
 * project's own folder among them. Only the text is read here: what may be reached inside the
 * folder is the reader's to decide, as it is for the project's own.
 */
export function inAddedFolder(
	folders: readonly AddedFolder[],
	path: unknown,
): { folder: AddedFolder; rel: string } | undefined {
	if (typeof path !== 'string' || folders.length === 0) return undefined
	const asked = trimmed(slashed(path))
	let best: { folder: AddedFolder; rel: string; length: number } | undefined
	for (const folder of folders)
		for (const spelling of folder.spellings) {
			const inside =
				folded(asked) === folded(spelling)
					? ''
					: folded(asked).startsWith(folded(`${spelling}/`))
						? asked.slice(spelling.length + 1)
						: undefined
			// The innermost folder wins, so a folder added inside another added one is its own.
			if (inside !== undefined && (!best || spelling.length > best.length))
				best = { folder, rel: inside, length: spelling.length }
		}
	return best && { folder: best.folder, rel: best.rel }
}

/** The name a file of an added folder is listed and opened by. */
export function addedPath(folder: AddedFolder, rel: string): string {
	return rel ? `${folder.path}/${rel}` : folder.path
}
