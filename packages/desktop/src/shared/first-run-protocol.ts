/**
 * The first-run page: what main tells the window, what the folder search returns, and the limits
 * the search keeps. Nothing here is a secret, and nothing in a search result is message text.
 */

/** How the first run ended. `existing` is written silently for a profile that was already in use. */
export type FirstRunOutcome = 'started' | 'skipped' | 'existing'

export interface FirstRunState {
	/** True while the first-run page is what the window opens on. */
	show: boolean
}

/** What is saved once the first run is over. Absent means it is not over. */
export interface FirstRunFile {
	finishedAt: string
	outcome: FirstRunOutcome
}

/** One folder found in the history of another tool. Only paths and a remote's owner/name. */
export interface ScannedFolder {
	/** The folder, as the person's computer names it. */
	path: string
	/** The folder's path with the home folder written as `~`, for showing. */
	display: string
	/** The folder's own name. */
	name: string
	/** `owner/name` of the `origin` remote, never the address and never a credential. */
	remote?: string
	/** Milliseconds since the epoch of the newest history for this folder. */
	lastUsedAt: number
	/** How many sessions of history named this folder. */
	count: number
}

export interface ScanResult {
	folders: ScannedFolder[]
	/** True when a limit of time or count stopped the search early. */
	truncated: boolean
}

/** The answer to adding the ticked folders. One entry per folder asked for. */
export interface TrustScannedResult {
	results: {
		path: string
		status: 'added' | 'already' | 'review' | 'failed'
	}[]
}

/** Bounds the folder search keeps, so a huge history cannot hold the window. */
export const SCAN_LIMITS = {
	/** Bytes read from the start of one history file. */
	fileBytes: 1024 * 1024,
	/** Records looked at in one history file before giving up on it. */
	fileRecords: 1000,
	/** History files looked at for one source, newest first. */
	filesPerSource: 5000,
	/** Folders kept in one answer. */
	folders: 500,
	/** Bytes read from a git config. */
	configBytes: 1024 * 1024,
	/** Milliseconds the whole search may take. */
	budgetMs: 6000,
	/** The longest path accepted. */
	pathChars: 4096,
} as const

export const FIRST_RUN_DEFAULT_OUTCOME: FirstRunOutcome = 'started'

export function isFirstRunOutcome(value: unknown): value is FirstRunOutcome {
	return value === 'started' || value === 'skipped' || value === 'existing'
}

/** A saved file read back; anything that is not a finished first run reads as not finished. */
export function readFirstRunFile(value: unknown): FirstRunFile | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const record = value as Record<string, unknown>
	if (typeof record.finishedAt !== 'string' || Number.isNaN(Date.parse(record.finishedAt)))
		return undefined
	if (!isFirstRunOutcome(record.outcome)) return undefined
	return { finishedAt: record.finishedAt, outcome: record.outcome }
}
