import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

/**
 * The project record, split from its folder. A project is a name, an id and a (possibly empty) list
 * of folders the person has given it; it is not a folder. Folder projects migrate to a record with
 * one granted folder. A folderless project has none and works in `filesFolder`, the Namzu-managed
 * files area under the Namzu home (`<home>/projects/<slug>/files`).
 *
 * The record is written beside the older files, never over them:
 * - `projects.json` (the list of folder paths) and `project-access.json` stay readable and are
 *   never rewritten by a migration. While the record exists, `projects.json` is still mirrored
 *   with the folder projects, so an older Namzu opens the same list; folderless projects are not
 *   in the mirror, an older Namzu has no place for them.
 * - Rollback is "delete or move aside `project-records.json`": the next start migrates again from
 *   the older files. `rollbackProjectRecords` does the move.
 * - A damaged record is moved aside as `.bad` and rebuilt from the older files.
 * - The migration grants nothing: the one folder of a project is the folder it already had, and
 *   an extra folder is kept only if the person had already listed it.
 */
export const RECORDS_FILE = 'project-records.json'
const FILE_VERSION = 2
const MAX_FILE_BYTES = 4 * 1024 * 1024

export interface ProjectFolderGrant {
	path: string
	/** The folder conversations start in without asking. */
	default?: true
	/** `active` now; F3 adds `revoked`. */
	state: 'active'
}

export interface ProjectRecord {
	id: string
	name: string
	folders: ProjectFolderGrant[]
	/** Set for a project with no folder of its own: where its conversations work and its files live. */
	filesFolder?: string
	/** `false` only when the person turned "Your computer" off for the project. */
	computer?: false
	createdAt: string
}

export interface RecordsFile {
	version: typeof FILE_VERSION
	projects: ProjectRecord[]
	migrated?: { at: string; from: string[] }
}

export function isFolderless(record: ProjectRecord): boolean {
	return record.filesFolder !== undefined
}

/** The folder the project's engine runs in: its files area, or its one folder. */
export function workFolderOf(record: ProjectRecord): string | undefined {
	return (
		record.filesFolder ??
		record.folders.find((item) => item.default)?.path ??
		record.folders[0]?.path
	)
}

/** What the older files held, as read: no id is invented for a path the app never knew. */
export interface LegacyInputs {
	/** `projects.json`: undefined when absent or damaged. */
	paths?: readonly string[]
	/** `project-access.json`, keyed by project id: undefined when absent or damaged. */
	access?: Readonly<Record<string, { computer?: false; folders?: readonly string[] }>>
	/** The id a project path already has in the app's saved state, if any. */
	idOf?: (path: string) => string | undefined
	/** The name the sidebar shows for a path. */
	nameOf?: (path: string) => string | undefined
	/** Extra folders the Edit project dialog keeps for a project folder. */
	extraOf?: (path: string) => readonly string[]
	now?: () => Date
}

/** Every folder project in the older files becomes a record with its one granted folder. */
export function migrateLegacy(input: LegacyInputs): ProjectRecord[] {
	const now = (input.now?.() ?? new Date()).toISOString()
	const seen = new Set<string>()
	const out: ProjectRecord[] = []
	for (const path of input.paths ?? []) {
		if (typeof path !== 'string' || path === '' || seen.has(path)) continue
		seen.add(path)
		const id = input.idOf?.(path) ?? randomUUID()
		const access = input.access?.[id]
		const extras = [...(input.extraOf?.(path) ?? []), ...(access?.folders ?? [])]
		const listed = new Set<string>([path])
		const folders: ProjectFolderGrant[] = [{ path, default: true, state: 'active' }]
		for (const extra of extras) {
			if (typeof extra !== 'string' || listed.has(extra)) continue
			listed.add(extra)
			folders.push({ path: extra, state: 'active' })
		}
		out.push({
			id,
			name: input.nameOf?.(path) ?? basename(path),
			folders,
			...(access?.computer === false ? { computer: false as const } : {}),
			createdAt: now,
		})
	}
	return out
}

/** `project-access.json` read without touching it; a damaged or missing file reads as undefined. */
export function readLegacyAccess(file: string): LegacyInputs['access'] {
	try {
		const parsed = JSON.parse(readFileSync(file, 'utf8')) as { projects?: Record<string, unknown> }
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
		const out: Record<string, { computer?: false; folders?: string[] }> = {}
		for (const [id, value] of Object.entries(parsed.projects ?? {})) {
			if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
			const raw = value as Record<string, unknown>
			out[id] = {
				...(raw.computer === false ? { computer: false as const } : {}),
				...(Array.isArray(raw.folders)
					? { folders: raw.folders.filter((item): item is string => typeof item === 'string') }
					: {}),
			}
		}
		return out
	} catch {
		return undefined
	}
}

/** `projects.json` read without touching it; a damaged or missing file reads as undefined. */
export function readLegacyPaths(file: string): string[] | undefined {
	try {
		const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
		return Array.isArray(parsed)
			? parsed.filter((item): item is string => typeof item === 'string')
			: undefined
	} catch {
		return undefined
	}
}

/** A folder name for a project's files area: letters and digits of the name plus a short id, never a UUID. */
export function filesSlug(name: string, id: string): string {
	const base = name
		.normalize('NFKD')
		.replace(/[^A-Za-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.toLowerCase()
		.slice(0, 40)
	const short = createHash('sha256').update(id).digest('hex').slice(0, 8)
	return `${base || 'project'}-${short}`
}

/** `<namzu home>/projects/<slug>/files`: the files area a folderless project works in. */
export function filesFolderFor(home: string, name: string, id: string): string {
	return join(home, 'projects', filesSlug(name, id), 'files')
}

export interface ProjectRecordsOptions {
	file: string
	onError?: (error: unknown, operation: 'read' | 'write') => void
	onDamaged?: (movedAside: boolean) => void
}

export class ProjectRecords {
	private projects: ProjectRecord[] = []
	/** True when the record was built from the older files in this run. */
	migratedNow = false

	constructor(private readonly options: ProjectRecordsOptions) {}

	/**
	 * Reads the record. With none (first start after the update, or after a rollback or damage),
	 * builds it from the older files and writes it beside them. Safe to call once at start.
	 */
	load(legacy: LegacyInputs): ProjectRecord[] {
		const value = readStoredFile({
			file: this.options.file,
			parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
			onDamaged: (movedAside) => this.options.onDamaged?.(movedAside),
			onUnreadable: (error) => this.options.onError?.(error, 'read'),
		})
		const list = value ? (value as { projects?: unknown }).projects : undefined
		if (Array.isArray(list)) {
			// An older Namzu may have run between two starts and removed a folder project from
			// projects.json, which it keeps writing; the removal is honoured. A project with no
			// folder is not in that file and stays. An unreadable file removes nothing.
			const listed = legacy.paths ? new Set(legacy.paths) : undefined
			this.projects = list
				.map(readRecord)
				.filter((item): item is ProjectRecord => item !== undefined)
				.filter((item) => {
					if (!listed || isFolderless(item)) return true
					const own = workFolderOf(item)
					return own !== undefined && listed.has(own)
				})
			this.migratedNow = false
			return this.list()
		}
		this.projects = migrateLegacy(legacy)
		this.migratedNow = true
		this.write(['projects.json', 'project-access.json'])
		return this.list()
	}

	list(): ProjectRecord[] {
		return structuredClone(this.projects)
	}

	get(id: string): ProjectRecord | undefined {
		const found = this.projects.find((item) => item.id === id)
		return found ? structuredClone(found) : undefined
	}

	byFilesFolder(path: string): ProjectRecord | undefined {
		const found = this.projects.find((item) => item.filesFolder === path)
		return found ? structuredClone(found) : undefined
	}

	/** A new project with no folder: its files area is named here and made by the caller. */
	addFolderless(options: { id?: string; name: string; home: string; now?: Date }): ProjectRecord {
		const id = options.id ?? randomUUID()
		const record: ProjectRecord = {
			id,
			name: options.name,
			folders: [],
			filesFolder: filesFolderFor(options.home, options.name, id),
			createdAt: (options.now ?? new Date()).toISOString(),
		}
		this.projects = [...this.projects, record]
		this.write()
		return structuredClone(record)
	}

	rename(id: string, name: string): void {
		const found = this.projects.find((item) => item.id === id)
		if (!found || found.name === name) return
		found.name = name
		this.write()
	}

	/**
	 * Keeps the folder projects in step with the list the app saves: a new folder gets a record, a
	 * folder that left is dropped. Folderless projects are never touched here (they have no path
	 * in the list); one is removed only through `remove`.
	 */
	syncFolderProjects(
		current: readonly { id: string; path: string; name: string }[],
		now: Date = new Date(),
	): void {
		const paths = new Set(current.map((item) => item.path))
		let next = this.projects.filter((item) => {
			if (isFolderless(item)) return true
			const own = item.folders.find((folder) => folder.default)?.path
			return own !== undefined && paths.has(own)
		})
		for (const item of current) {
			const known = next.find(
				(record) => !isFolderless(record) && workFolderOf(record) === item.path,
			)
			if (known) {
				if (known.name !== item.name) known.name = item.name
				continue
			}
			next = [
				...next,
				{
					id: item.id,
					name: item.name,
					folders: [{ path: item.path, default: true, state: 'active' }],
					createdAt: now.toISOString(),
				},
			]
		}
		if (JSON.stringify(next) === JSON.stringify(this.projects)) return
		this.projects = next
		this.write()
	}

	remove(id: string): void {
		const next = this.projects.filter((item) => item.id !== id)
		if (next.length === this.projects.length) return
		this.projects = next
		this.write()
	}

	private write(from?: string[]): void {
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			const body: RecordsFile = {
				version: FILE_VERSION,
				projects: this.projects,
				...(from ? { migrated: { at: new Date().toISOString(), from } } : {}),
			}
			const temporary = temporaryPathFor(this.options.file)
			writeFileSync(temporary, JSON.stringify(body), { mode: 0o600 })
			renameResilientSync(temporary, this.options.file, { cleanup: true })
		} catch (error) {
			this.options.onError?.(error, 'write')
		}
	}
}

function readRecord(value: unknown): ProjectRecord | undefined {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	if (typeof raw.id !== 'string' || raw.id === '' || typeof raw.name !== 'string') return undefined
	const folders: ProjectFolderGrant[] = []
	if (Array.isArray(raw.folders))
		for (const item of raw.folders) {
			if (item === null || typeof item !== 'object') continue
			const folder = item as Record<string, unknown>
			if (typeof folder.path !== 'string' || folder.path === '') continue
			folders.push({
				path: folder.path,
				...(folder.default === true ? { default: true as const } : {}),
				state: 'active',
			})
		}
	const filesFolder =
		typeof raw.filesFolder === 'string' && raw.filesFolder !== '' ? raw.filesFolder : undefined
	// A record that names neither a folder nor a files area cannot be opened.
	if (folders.length === 0 && filesFolder === undefined) return undefined
	return {
		id: raw.id,
		name: raw.name,
		folders,
		...(filesFolder ? { filesFolder } : {}),
		...(raw.computer === false ? { computer: false as const } : {}),
		createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date(0).toISOString(),
	}
}

/**
 * The rollback path: moves the record aside (`project-records.json.rolled-back`) and leaves the
 * older files exactly as they are, so the next start builds the record again from them, and an
 * older Namzu never saw it. Returns whether a record was moved.
 */
export function rollbackProjectRecords(file: string): boolean {
	if (!existsSync(file)) return false
	try {
		renameSync(file, `${file}.rolled-back`)
		return true
	} catch {
		return false
	}
}
