import { lstat, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeFolder } from '../shared/schedule-folder.js'
import {
	SCRATCH_MARKER_FILE,
	type ScratchMarker,
	isScratchFolderName,
	readScratchMarker,
	scratchRoot,
} from './scratch-workspace.js'

const DAY = 24 * 60 * 60 * 1000
/** An empty temporary folder goes after a week of nothing happening in it. */
export const EMPTY_AFTER_MS = 7 * DAY
/** A folder that holds files is never deleted; after a month the person is asked once about it. */
export const NOTICE_AFTER_MS = 30 * DAY
/** The look at how recently anything changed stops here, so a huge folder costs nothing. */
const LOOK_LIMIT = 2000

/**
 * The only things this sweep can do to a disk: look, take one marker file away, take one empty
 * folder away, and write one marker. There is no recursive removal here, on purpose.
 */
export interface ScratchDisk {
	list(directory: string): Promise<string[]>
	modified(path: string): Promise<{ at: number; directory: boolean; link: boolean } | undefined>
	removeFile(path: string): Promise<void>
	removeEmptyFolder(path: string): Promise<void>
	writeMarker(directory: string, marker: ScratchMarker): Promise<void>
}

export const realScratchDisk: ScratchDisk = {
	list: (directory) => readdir(directory),
	modified: async (path) => {
		try {
			const entry = await lstat(path)
			return { at: entry.mtimeMs, directory: entry.isDirectory(), link: entry.isSymbolicLink() }
		} catch {
			return undefined
		}
	},
	removeFile: (path) => unlink(path),
	removeEmptyFolder: (path) => rmdir(path),
	writeMarker: async (directory, marker) => {
		const path = join(directory, SCRATCH_MARKER_FILE)
		await writeFile(path, `${JSON.stringify(marker)}\n`, { mode: 0o600 })
	},
}

export interface ScratchSweepResult {
	removed: string[]
	/** Folders that hold files and are older than a month, told about for the first time now. */
	keepFilesNotice: string[]
}

/** The newest change anywhere inside a folder, without following a link out of it. */
async function newestChange(disk: ScratchDisk, directory: string): Promise<number> {
	let newest = 0
	let seen = 0
	const walk = async (path: string): Promise<void> => {
		const here = await disk.modified(path)
		if (!here || here.link) return
		newest = Math.max(newest, here.at)
		if (!here.directory) return
		for (const name of await disk.list(path)) {
			if (++seen > LOOK_LIMIT) return
			await walk(join(path, name))
		}
	}
	await walk(directory)
	return newest
}

/**
 * Whether a folder is one of `paths`, spelled any way the file system reads alike: slashes, a
 * trailing slash, and on Windows the case.
 */
export function folderIn(paths: Iterable<string>, windows: boolean): (path: string) => boolean {
	const key = (path: string) => {
		const text = normalizeFolder(path)
		return windows ? text.toLowerCase() : text
	}
	const wanted = new Set([...paths].map(key))
	return (path) => wanted.has(key(path))
}

/**
 * One pass over the chats' temporary folders. A folder goes only when everything is true: it
 * carries its marker, nothing but the marker is inside, a week has passed since anything changed
 * there, and no conversation or open project uses it. A folder with anything else in it is left
 * alone for good; once it is a month old the person is told, once.
 */
export async function sweepScratchFolders(input: {
	userData: string
	now: number
	inUse: (path: string) => boolean
	disk?: ScratchDisk
}): Promise<ScratchSweepResult> {
	const disk = input.disk ?? realScratchDisk
	const result: ScratchSweepResult = { removed: [], keepFilesNotice: [] }
	let root: string
	let names: string[]
	try {
		root = await scratchRoot(input.userData)
		names = await disk.list(root)
	} catch {
		return result
	}
	for (const name of names) {
		if (!isScratchFolderName(name)) continue
		const directory = join(root, name)
		try {
			const marker = await readScratchMarker(directory)
			if (!marker || input.inUse(directory)) continue
			const inside = await disk.list(directory)
			const newest = await newestChange(disk, directory)
			if (newest === 0) continue
			const age = input.now - newest
			if (inside.length === 1 && inside[0] === SCRATCH_MARKER_FILE) {
				if (age < EMPTY_AFTER_MS) continue
				await disk.removeFile(join(directory, SCRATCH_MARKER_FILE))
				try {
					await disk.removeEmptyFolder(directory)
				} catch (error) {
					// Something arrived between the look and the removal: the folder stays, marked again.
					await disk.writeMarker(directory, marker)
					throw error
				}
				result.removed.push(directory)
				continue
			}
			if (age >= NOTICE_AFTER_MS && marker.noticedAt === undefined) {
				await disk.writeMarker(directory, {
					...marker,
					noticedAt: new Date(input.now).toISOString(),
				})
				result.keepFilesNotice.push(directory)
			}
		} catch {
			// One folder that cannot be read never stops the others, and is never touched.
		}
	}
	return result
}
