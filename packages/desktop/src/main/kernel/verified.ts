import { join } from 'node:path'
import { FILES_LIST_NAME, type FilesList, type FolderStat } from './files-list.js'
import type { KernelPaths } from './state.js'

/**
 * `versions/<version>.verified.json`: what a full check saw, kept beside the version folder so the
 * next start can tell that no file has changed since (same list, same sizes, same times) and need
 * not read every file before the first screen. It is a memory of a check, not a proof: the full
 * check still runs after the first screen on every start that relied on it.
 */

export interface VerifiedRecord {
	schema: 1
	version: string
	/** Digest of files.json: a record for another list of files is not this record. */
	filesSha512: string
	checkedAt: number
	files: { path: string; size: number; mtimeMs: number }[]
}

export function verifiedPath(paths: KernelPaths, version: string): string {
	return join(paths.versions, `${version}.verified.json`)
}

/** The record for a walk, or undefined when the file system did not give times. */
export function buildRecord(
	version: string,
	filesSha512: string,
	checkedAt: number,
	stats: ReadonlyMap<string, FolderStat>,
): VerifiedRecord | undefined {
	const files: VerifiedRecord['files'] = []
	for (const [path, stat] of [...stats].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
		if (stat.mtimeMs === undefined || !Number.isFinite(stat.mtimeMs)) return undefined
		files.push({ path, size: stat.size, mtimeMs: stat.mtimeMs })
	}
	return { schema: 1, version, filesSha512, checkedAt, files }
}

export function parseVerified(bytes: Uint8Array): VerifiedRecord | undefined {
	try {
		const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
		if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
		const raw = value as Record<string, unknown>
		if (raw.schema !== 1 || typeof raw.version !== 'string' || typeof raw.filesSha512 !== 'string')
			return undefined
		if (typeof raw.checkedAt !== 'number' || !Array.isArray(raw.files)) return undefined
		const files: VerifiedRecord['files'] = []
		for (const entry of raw.files as unknown[]) {
			if (!entry || typeof entry !== 'object') return undefined
			const { path, size, mtimeMs } = entry as Record<string, unknown>
			if (typeof path !== 'string' || typeof size !== 'number' || typeof mtimeMs !== 'number')
				return undefined
			files.push({ path, size, mtimeMs })
		}
		return {
			schema: 1,
			version: raw.version,
			filesSha512: raw.filesSha512,
			checkedAt: raw.checkedAt,
			files,
		}
	} catch {
		return undefined
	}
}

/**
 * True when the folder as it is now (the walk) is the folder the record saw: the same files and
 * no others, each with the listed size and the recorded size and time.
 */
export function matchesRecord(
	record: VerifiedRecord,
	version: string,
	filesSha512: string,
	list: FilesList,
	stats: ReadonlyMap<string, FolderStat>,
): boolean {
	if (record.version !== version || record.filesSha512 !== filesSha512) return false
	if (record.files.length !== stats.size) return false
	const listed = new Map(list.files.map((file) => [file.path, file.size]))
	for (const entry of record.files) {
		const now = stats.get(entry.path)
		if (!now || now.size !== entry.size || now.mtimeMs !== entry.mtimeMs) return false
		if (entry.path === FILES_LIST_NAME) continue
		if (listed.get(entry.path) !== entry.size) return false
	}
	for (const path of listed.keys()) if (!stats.has(path)) return false
	return true
}
