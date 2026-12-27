/**
 * The folders a person added to a conversation (`/add dir`), kept in the conversation's own folder
 * so a resume can add them again. A build that does not read them leaves the file alone.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { writeJsonAtomic } from '../../schedule/store/atomic.js'

const FILE = 'added-folders.json'
/** A file larger than this is not read: it is not one this program wrote. */
const MAX_BYTES = 64 * 1024

export function readSavedFolders(conversationDir: string): readonly string[] {
	try {
		const raw = readFileSync(join(conversationDir, FILE))
		if (raw.length > MAX_BYTES) return []
		const parsed = JSON.parse(raw.toString('utf8')) as { folders?: unknown }
		return Array.isArray(parsed?.folders)
			? parsed.folders.filter((folder): folder is string => typeof folder === 'string')
			: []
	} catch {
		return []
	}
}

/**
 * Take one out of what is kept, so that a resume does not bring it back. False when the file that
 * holds it could not be written.
 */
export function forgetSavedFolder(conversationDir: string, folder: string): boolean {
	const kept = readSavedFolders(conversationDir)
	const next = kept.filter((entry) => entry !== folder)
	if (next.length === kept.length) return true
	try {
		writeJsonAtomic(join(conversationDir, FILE), { folders: next })
		return true
	} catch {
		return false
	}
}

/** Keep these with what is already kept. A file that cannot be written loses nothing else. */
export function saveFolders(conversationDir: string, folders: readonly string[]): void {
	const kept = readSavedFolders(conversationDir)
	const next = [...new Set([...kept, ...folders])]
	if (next.length === kept.length) return
	try {
		writeJsonAtomic(join(conversationDir, FILE), { folders: next })
	} catch {
		// The folder stays added for this run; it is not brought back next time.
	}
}
