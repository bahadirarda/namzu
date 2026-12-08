import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import {
	type FirstRunFile,
	type FirstRunOutcome,
	isFirstRunOutcome,
	readFirstRunFile,
} from '../shared/first-run-protocol.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 4 * 1024

/**
 * Whether the first-run page has been through, in `first-run.json` beside the other Desktop files.
 * A missing, damaged or hand-edited file reads as "not finished"; the decision in
 * {@link firstRunShows} then looks at what the profile already holds, so a damaged file never
 * puts the page in front of a person who has been using the app.
 */
export class FirstRunStore {
	private current: FirstRunFile | undefined
	constructor(
		private readonly file: string,
		private readonly options: { now?: () => Date } = {},
	) {
		this.current = this.read()
	}

	get(): FirstRunFile | undefined {
		return this.current ? { ...this.current } : undefined
	}

	/** Saves how the first run ended. Throws when the file cannot be written: the page then stays. */
	finish(outcome: unknown): FirstRunFile {
		if (!isFirstRunOutcome(outcome)) throw new Error('Invalid first-run outcome.')
		const next: FirstRunFile = {
			finishedAt: (this.options.now?.() ?? new Date()).toISOString(),
			outcome,
		}
		mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
		const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`
		writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, ...next }), { mode: 0o600 })
		renameResilientSync(temporary, this.file, { cleanup: true })
		this.current = next
		return { ...next }
	}

	private read(): FirstRunFile | undefined {
		try {
			if (statSync(this.file).size > MAX_FILE_BYTES) return undefined
			return readFirstRunFile(JSON.parse(readFileSync(this.file, 'utf8')))
		} catch {
			return undefined
		}
	}
}

/**
 * The files in Desktop's data folder that only a profile in use has. `desktop-settings.json` is
 * not one: the first-run page itself writes a setting, and that must not end the first run.
 */
const USE_FILES = [
	'projects.json',
	'project-records.json',
	'trusted-folders.json',
	'project-names.json',
	'project-access.json',
	// Written only once a conversation has been in front of the person.
	'transcript-snapshot.json',
] as const

function holdsEntries(file: string): boolean {
	try {
		const info = statSync(file)
		if (!info.isFile() || info.size === 0) return false
		const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
		if (Array.isArray(value)) return value.length > 0
		if (!value || typeof value !== 'object') return false
		// `{ version, folders: {...} }` and `{ version, projects: [...] }`: only a list or a map with
		// entries counts; a version, a time or the record of a migration says nothing about use.
		return Object.entries(value).some(([key, entry]) => {
			if (key === 'version' || key === 'migrated') return false
			if (Array.isArray(entry)) return entry.length > 0
			return entry !== null && typeof entry === 'object' && Object.keys(entry).length > 0
		})
	} catch {
		// A file that exists but cannot be read still says the profile was used.
		return existsSync(file)
	}
}

/** Whether Desktop's data folder shows a profile that has already been used. */
export function profileInUse(userData: string): boolean {
	return USE_FILES.some((name) => holdsEntries(join(userData, name)))
}

/**
 * The one decision, made in main before the first window shows: a finished first run never shows
 * again; a profile already in use is marked finished without being asked; any other profile is new.
 */
export function firstRunShows(store: FirstRunStore, userData: string): boolean {
	if (store.get()) return false
	if (profileInUse(userData)) {
		try {
			store.finish('existing' satisfies FirstRunOutcome)
		} catch {
			// The mark is only a shortcut for the next start: the profile is in use either way.
		}
		return false
	}
	return true
}
