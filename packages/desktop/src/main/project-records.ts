import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	PROJECT_FOLDERS_LIMIT,
	addFolderProblem,
	folderInside,
	sameFolder,
} from '../shared/project-folders-protocol.js'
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
 *
 * From the folder-access step on, the record is where the extra folders and the "Your computer"
 * choice live. `project-folders.json` (the extra folders, as the Edit project dialog keeps them)
 * and `project-access.json` (the computer switch) are still written in step with it, with the
 * active folders only, so an older Namzu reads the same lists. A folder that is `revoked` is in
 * the record alone: an older Namzu sees it as removed, which is what it is to it.
 */
export const RECORDS_FILE = 'project-records.json'
const FILE_VERSION = 2
const MAX_FILE_BYTES = 4 * 1024 * 1024

export interface ProjectFolderGrant {
	path: string
	/**
	 * Set on the folder a folder project is (its own), which is where its engine runs. It is not
	 * the folder new conversations start in: that is `startIn`.
	 */
	default?: true
	/**
	 * `active`: Namzu may use it without asking. `revoked`: it was switched off (turning "Your
	 * computer" off revokes every extra folder); it stays listed until the person allows it again
	 * or removes it.
	 */
	state: 'active' | 'revoked'
}

/** @deprecated No longer a limit on the folders conversations keep; a test still names it. */
export const CONVERSATION_FOLDERS_KEPT = 500
export const MAX_GRANTED_FOLDERS = PROJECT_FOLDERS_LIMIT

/**
 * What a record is. `folder`: work in a folder of the person's, plain folder work. `project`: a
 * named container (files, instructions, threads) that is not a folder; folders are attached to it.
 */
export type ProjectKind = 'folder' | 'project'

export interface ProjectRecord {
	id: string
	name: string
	/**
	 * Written only by a new project made without a folder. Records from earlier versions have none
	 * and read through `projectKindOf`; reading never writes it into the file.
	 */
	kind?: ProjectKind
	folders: ProjectFolderGrant[]
	/** Set for a project with no folder of its own: where its conversations work and its files live. */
	filesFolder?: string
	/** `false` only when the person turned "Your computer" off for the project. */
	computer?: false
	/**
	 * The folder marked Default: the path of an active one. Absent: a folder project starts in its
	 * own folder; a project with no folder of its own starts in its files area. `ask` is what an
	 * earlier version wrote when it asked for each conversation; it picks no folder.
	 */
	startIn?: 'ask' | string
	/** The folder each conversation was set to work in, by conversation id. */
	conversationFolders?: Record<string, string>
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

/**
 * The kind of a record. A stored kind wins; without one, a record with a files folder (made
 * without a folder since 0.8.97) is a project and a record with folders is folder work.
 */
export function projectKindOf(record: Pick<ProjectRecord, 'kind' | 'filesFolder'>): ProjectKind {
	if (record.kind === 'folder' || record.kind === 'project') return record.kind
	return record.filesFolder !== undefined ? 'project' : 'folder'
}

/** The folder a folder project is: where its engine runs. Undefined for a project with no folder. */
export function ownFolderOf(record: ProjectRecord): string | undefined {
	if (isFolderless(record)) return undefined
	return (record.folders.find((item) => item.default) ?? record.folders[0])?.path
}

/** The folders the person gave the project, besides the folder a folder project is. */
export function grantedFolders(record: ProjectRecord): ProjectFolderGrant[] {
	const own = ownFolderOf(record)
	return record.folders.filter((item) => item.path !== own)
}

/** What a conversation may use now: the granted folders that are active, none when the computer is off. */
export function activeDirectories(record: ProjectRecord): string[] {
	if (record.computer === false) return []
	return grantedFolders(record)
		.filter((item) => item.state === 'active')
		.map((item) => item.path)
}

/** What a new conversation does about its folder. */
export type StartFolder = { kind: 'files' } | { kind: 'folder'; path: string }

/**
 * The folder new work goes into: the one marked Default when it is still usable, else the
 * project's own folder. A project with no folder of its own and no usable Default works in its
 * files area: no folder is picked for the person until they mark one.
 */
export function startFolderOf(record: ProjectRecord): StartFolder {
	const own = ownFolderOf(record)
	const usable = [...(own ? [own] : []), ...activeDirectories(record)]
	const chosen = record.startIn
	const path = chosen !== undefined && usable.includes(chosen) ? chosen : own
	return path === undefined ? { kind: 'files' } : { kind: 'folder', path }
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
		out.push(
			revokeWhenComputerOff({
				id,
				name: input.nameOf?.(path) ?? basename(path),
				folders,
				...(access?.computer === false ? { computer: false as const } : {}),
				createdAt: now,
			}),
		)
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
				.map((item) => narrowToOlderFiles(item, legacy))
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
			kind: 'project',
			folders: [],
			filesFolder: filesFolderFor(options.home, options.name, id),
			createdAt: (options.now ?? new Date()).toISOString(),
		}
		this.projects = [...this.projects, record]
		this.write()
		return structuredClone(record)
	}

	private mutate(id: string, change: (record: ProjectRecord) => void): ProjectRecord {
		const found = this.projects.find((item) => item.id === id)
		if (!found) throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		change(found)
		this.write()
		return structuredClone(found)
	}

	/**
	 * Throws, in words, when this folder cannot be given to the project: the checks `addFolder`
	 * makes, without changing anything. `spelled` gives a kept path the letter case the disk has for
	 * it now, so a folder renamed in case alone is still the one listed.
	 */
	checkFolder(
		id: string,
		path: string,
		caseInsensitive: boolean,
		spelled: (path: string) => string = (kept) => kept,
	): void {
		const found = this.projects.find((item) => item.id === id)
		if (!found) throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		// Only a path that could be this one in another case is looked up.
		const now = (kept: string) =>
			folderInside(kept, path, true) || folderInside(path, kept, true) ? spelled(kept) : kept
		const own = ownFolderOf(found)
		if (own !== undefined && sameFolder(now(own), path, caseInsensitive))
			throw new ExpectedHostAnswer('This project’s own folder is always available.')
		const listed = found.folders.map((item) => now(item.path))
		const covering = listed.find((known) => folderInside(known, path, caseInsensitive))
		if (covering !== undefined && !sameFolder(covering, path, caseInsensitive))
			throw new ExpectedHostAnswer(
				`“${basename(covering) || covering}” already covers that folder: a folder includes the folders inside it.`,
			)
		const problem = addFolderProblem(listed, path, caseInsensitive)
		if (problem === 'This folder is already in the project.')
			throw new ExpectedHostAnswer('That folder is already on the list.')
		if (problem === 'This folder holds a folder the project already has.')
			throw new ExpectedHostAnswer(
				'That folder holds a folder already on the list. Remove the smaller one first, then give this one.',
			)
		if (problem) throw new ExpectedHostAnswer(problem)
	}

	/**
	 * Gives the project a folder, with the person's consent already taken by the caller. Refused in
	 * words when the folder is the project's own, is listed, holds or lies inside a listed one (a
	 * grant covers the folders inside it), or the list is full. The first folder of a project with
	 * none of its own becomes the one new conversations start in.
	 */
	addFolder(
		id: string,
		path: string,
		caseInsensitive: boolean,
		spelled?: (path: string) => string,
	): ProjectRecord {
		this.checkFolder(id, path, caseInsensitive, spelled)
		return this.mutate(id, (record) => {
			const hadActive = activeDirectories(record).length > 0
			record.folders = [...record.folders, { path, state: 'active' }]
			if (isFolderless(record) && !hadActive && record.startIn === undefined) record.startIn = path
		})
	}

	/**
	 * Takes a granted folder off the list, under every spelling in case the list has for it. The
	 * project's own folder cannot be taken off.
	 */
	removeFolder(
		id: string,
		path: string,
		spelled: (path: string) => string = (kept) => kept,
	): ProjectRecord {
		return this.mutate(id, (record) => {
			if (path === ownFolderOf(record))
				throw new ExpectedHostAnswer(
					'The project’s own folder stays. Remove the project to take it away.',
				)
			if (!record.folders.some((item) => item.path === path))
				throw new ExpectedHostAnswer('That folder is no longer on the list.')
			const own = ownFolderOf(record)
			const other = (kept: string) =>
				kept !== own && sameFolder(kept, path, true) && spelled(kept) === spelled(path)
			const gone = record.folders.filter((item) => item.path === path || other(item.path))
			record.folders = record.folders.filter((item) => !gone.includes(item))
			if (gone.some((item) => item.path === record.startIn)) delete record.startIn
		})
	}

	/** Approves a folder again after it was switched off. */
	allowFolder(id: string, path: string): ProjectRecord {
		return this.mutate(id, (record) => {
			const found = record.folders.find((item) => item.path === path)
			if (!found || path === ownFolderOf(record))
				throw new ExpectedHostAnswer('That folder is no longer on the list.')
			if (record.computer === false)
				throw new ExpectedHostAnswer('Turn on “Your computer” first, then allow the folder.')
			found.state = 'active'
		})
	}

	/** "Your computer" Off revokes every granted folder; turning it On leaves them to be allowed again. */
	setComputer(id: string, on: boolean): ProjectRecord {
		return this.mutate(id, (record) => {
			if (on) delete record.computer
			else {
				record.computer = false
				for (const item of record.folders)
					if (item.path !== ownFolderOf(record)) item.state = 'revoked'
			}
		})
	}

	/** Marks an active folder as Default, or null to go back to the natural choice. */
	setStartIn(id: string, value: 'ask' | string | null): ProjectRecord {
		return this.mutate(id, (record) => {
			if (value === null) delete record.startIn
			else if (value === 'ask') record.startIn = 'ask'
			else {
				const own = ownFolderOf(record)
				const usable = value === own || activeDirectories(record).includes(value)
				if (!usable)
					throw new ExpectedHostAnswer('Choose a folder that is on the list and allowed.')
				record.startIn = value
			}
		})
	}

	/**
	 * Replaces the granted folders with a whole list: new ones join as active, ones left out leave.
	 * The app no longer saves a list this way; folders are given and taken away one at a time.
	 */
	replaceGranted(id: string, paths: readonly string[]): void {
		const found = this.projects.find((item) => item.id === id)
		if (!found) return
		const own = ownFolderOf(found)
		const wanted = new Set(paths.filter((path) => path !== own))
		const before = JSON.stringify(found.folders)
		const kept = found.folders.filter(
			(item) => item.path === own || item.state === 'revoked' || wanted.has(item.path),
		)
		const have = new Set(kept.map((item) => item.path))
		for (const path of wanted) if (!have.has(path)) kept.push({ path, state: 'active' })
		found.folders = kept
		if (
			found.startIn &&
			found.startIn !== 'ask' &&
			!kept.some((item) => item.path === found.startIn)
		)
			delete found.startIn
		if (JSON.stringify(found.folders) !== before) this.write()
	}

	/** The folder a conversation was set to work in, recorded when it first sends. */
	setConversationFolder(id: string, conversationId: string, path: string | undefined): void {
		const found = this.projects.find((item) => item.id === id)
		if (!found) return
		// Kept for as long as the conversation is there: the caller lets one go when it is deleted.
		const next = { ...(found.conversationFolders ?? {}) }
		delete next[conversationId]
		if (path !== undefined) next[conversationId] = path
		if (JSON.stringify(next) === JSON.stringify(found.conversationFolders ?? {})) return
		if (Object.keys(next).length === 0) delete found.conversationFolders
		else found.conversationFolders = next
		this.write()
	}

	/** The conversations set to work in this folder or one inside it. */
	conversationsIn(id: string, path: string, caseInsensitive: boolean): string[] {
		const found = this.projects.find((item) => item.id === id)
		return Object.entries(found?.conversationFolders ?? {})
			.filter(([, folder]) => folderInside(path, folder, caseInsensitive))
			.map(([conversation]) => conversation)
	}

	/** The record whose engine runs at this path: its own folder, or its files area. */
	byRoot(path: string): ProjectRecord | undefined {
		const found = this.projects.find((item) => workFolderOf(item) === path)
		return found ? structuredClone(found) : undefined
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
			let text = JSON.stringify(body)
			// A larger record is not read back at all, so only then do the oldest choices give way.
			while (Buffer.byteLength(text) > MAX_FILE_BYTES && dropOldestConversations(this.projects))
				text = JSON.stringify(body)
			const temporary = temporaryPathFor(this.options.file)
			writeFileSync(temporary, text, { mode: 0o600 })
			renameResilientSync(temporary, this.options.file, { cleanup: true })
		} catch (error) {
			this.options.onError?.(error, 'write')
		}
	}
}

/** Takes a tenth of the longest list of conversation folders, oldest first; false with none left. */
function dropOldestConversations(projects: ProjectRecord[]): boolean {
	const kept = (item: ProjectRecord) => Object.keys(item.conversationFolders ?? {})
	const [longest] = [...projects].sort((a, b) => kept(b).length - kept(a).length)
	const ids = longest ? kept(longest) : []
	if (!longest?.conversationFolders || !ids.length) return false
	for (const id of ids.slice(0, Math.ceil(ids.length / 10))) delete longest.conversationFolders[id]
	return true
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
				state: folder.state === 'revoked' ? 'revoked' : 'active',
			})
		}
	const filesFolder =
		typeof raw.filesFolder === 'string' && raw.filesFolder !== '' ? raw.filesFolder : undefined
	// A record that names neither a folder nor a files area cannot be opened.
	if (folders.length === 0 && filesFolder === undefined) return undefined
	const startIn = typeof raw.startIn === 'string' && raw.startIn !== '' ? raw.startIn : undefined
	const kept: Record<string, string> = {}
	if (raw.conversationFolders && typeof raw.conversationFolders === 'object')
		for (const [conversation, path] of Object.entries(raw.conversationFolders))
			if (typeof path === 'string' && path !== '' && conversation !== '') kept[conversation] = path
	const record: ProjectRecord = {
		id: raw.id,
		name: raw.name,
		...(raw.kind === 'folder' || raw.kind === 'project' ? { kind: raw.kind } : {}),
		folders,
		...(filesFolder ? { filesFolder } : {}),
		...(raw.computer === false ? { computer: false as const } : {}),
		...(startIn ? { startIn } : {}),
		...(Object.keys(kept).length > 0 ? { conversationFolders: kept } : {}),
		createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date(0).toISOString(),
	}
	return revokeWhenComputerOff(record)
}

/**
 * An older Namzu may have run between two starts. What it did to narrow a project is honoured: a
 * computer it switched off stays off, a folder it took off the list stays off. What it added is
 * not read back, so the upgrade never widens what the person last saw in the newer Namzu.
 */
function narrowToOlderFiles(record: ProjectRecord, legacy: LegacyInputs): ProjectRecord {
	if (legacy.access?.[record.id]?.computer === false && record.computer !== false)
		record.computer = false
	const root = workFolderOf(record)
	if (root !== undefined && legacy.extraOf) {
		const older = new Set(legacy.extraOf(root))
		const own = ownFolderOf(record)
		record.folders = record.folders.filter(
			(item) => item.path === own || item.state === 'revoked' || older.has(item.path),
		)
		if (record.startIn && record.startIn !== 'ask' && record.startIn !== own)
			if (!record.folders.some((item) => item.path === record.startIn)) delete record.startIn
	}
	return revokeWhenComputerOff(record)
}

/** With "Your computer" off no granted folder is active: a record an earlier step wrote is read that way. */
function revokeWhenComputerOff(record: ProjectRecord): ProjectRecord {
	if (record.computer !== false) return record
	const own = ownFolderOf(record)
	for (const item of record.folders) if (item.path !== own) item.state = 'revoked'
	return record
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
