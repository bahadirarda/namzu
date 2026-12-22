import { realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

/** The most extra folders one project can carry. */
export const MOST_PROJECT_FOLDERS = 16

const folders = new Map<string, readonly string[]>()
const listeners = new Map<string, Set<() => unknown>>()
const settling = new Map<string, Promise<unknown>>()

/**
 * Folders the desktop application added to a project besides its own, checked here once more:
 * each must be an absolute path to a folder that exists, and one inside the project folder
 * (which the engine already reaches) is dropped. Answers the folders as the engine will hold
 * them, resolved to their real paths, without duplicates.
 */
export function resolveProjectFolders(cwd: string, raw: readonly unknown[]): string[] {
	if (raw.length > MOST_PROJECT_FOLDERS)
		throw new Error(`A project can carry ${MOST_PROJECT_FOLDERS} extra folders at most.`)
	let root: string
	try {
		root = realpathSync(cwd)
	} catch {
		root = resolve(cwd)
	}
	const kept: string[] = []
	for (const entry of raw) {
		if (
			typeof entry !== 'string' ||
			entry.length === 0 ||
			entry.length > 4096 ||
			!isAbsolute(entry)
		)
			throw new Error('Each extra folder must be a full path.')
		let real: string
		try {
			if (!statSync(entry).isDirectory()) throw new Error(`This is not a folder: ${entry}`)
			real = realpathSync(entry)
		} catch (error) {
			if (error instanceof Error && error.message.startsWith('This is not a folder')) throw error
			throw new Error(`This folder does not exist: ${entry}`)
		}
		const rel = relative(root, real)
		if (rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) continue
		if (!kept.includes(real)) kept.push(real)
	}
	return kept
}

/** Remembers the extra folders for the project this host serves; the next conversation opened reads them. */
export function setProjectFolders(cwd: string, raw: readonly unknown[]): string[] {
	const kept = resolveProjectFolders(cwd, raw)
	// An empty list is kept too: it says the person took the last folder away.
	folders.set(cwd, kept)
	// Told now, not at the next turn: a reply or thread already running loses a removed folder.
	const told = Promise.all([...(listeners.get(cwd) ?? [])].map(async (listener) => listener()))
	// Read by whoever waits below; a caller that does not wait must not leave it unhandled.
	told.catch(() => undefined)
	settling.set(cwd, told)
	return kept
}

/**
 * Settles when the work a removed folder held has ended, for the list `cwd` was last sent. Rejects
 * when something could not be stopped.
 */
export async function projectFoldersSettled(cwd: string): Promise<void> {
	await settling.get(cwd)
}

/** Told each time the app sends the folders of `cwd`. Returns how to stop being told. */
export function onProjectFoldersSent(cwd: string, listener: () => unknown): () => void {
	const set = listeners.get(cwd) ?? new Set<() => unknown>()
	set.add(listener)
	listeners.set(cwd, set)
	return () => {
		set.delete(listener)
		if (set.size === 0 && listeners.get(cwd) === set) listeners.delete(cwd)
	}
}

/** What the app last sent for `cwd`; undefined while it has sent nothing to this host. */
export function sentProjectFolders(cwd: string): readonly string[] | undefined {
	return folders.get(cwd)
}

/** The extra folders a conversation opened in `cwd` now starts with. */
export function projectFoldersFor(cwd: string): readonly string[] {
	return folders.get(cwd) ?? []
}
