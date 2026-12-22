import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { orderedFolders } from '../shared/project-folders-protocol.js'
import {
	MAX_ACCESS_FOLDERS,
	type ProjectAccessFolder,
	type ProjectAccessView,
	readFolderPath,
	readProjectId,
} from '../shared/project-usage-protocol.js'
import { type BroadFolderEnv, canonicalFolder, classifyBroadFolder } from './folder-access.js'
import type { ProjectFolderStore } from './project-folders.js'
import {
	type ProjectRecord,
	type ProjectRecords,
	activeDirectories,
	grantedFolders,
	isFolderless,
	ownFolderOf,
	startFolderOf,
	workFolderOf,
} from './project-records.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 2 * 1024 * 1024

interface Entry {
	/** `false` only when the person turned the computer off for this project. */
	computer?: false
	folders?: string[]
}

/**
 * `project-access.json`, the file an older Namzu keeps the computer switch in. The project record
 * is where the choice lives now; this is written in step with it so an older Namzu reads the same
 * switch, and nothing here is read back for a project the record knows.
 */
export class LegacyAccessMirror {
	private entries: Record<string, Entry>
	constructor(
		private readonly file: string,
		private readonly onError?: (error: unknown, operation: 'read' | 'write') => void,
	) {
		this.entries = this.read()
	}

	setComputer(projectId: string, on: boolean): void {
		const entry = { ...(this.entries[projectId] ?? {}) }
		if (on) delete entry.computer
		else entry.computer = false
		const next = { ...this.entries }
		if (entry.computer === undefined && (entry.folders?.length ?? 0) === 0) delete next[projectId]
		else next[projectId] = entry
		this.entries = next
		this.save()
	}

	forget(projectId: string): void {
		if (!(projectId in this.entries)) return
		const next = { ...this.entries }
		delete next[projectId]
		this.entries = next
		this.save()
	}

	private save(): void {
		try {
			mkdirSync(dirname(this.file), { recursive: true })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, projects: this.entries }), {
				mode: 0o600,
			})
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			this.onError?.(error, 'write')
		}
	}

	private read(): Record<string, Entry> {
		try {
			const text = readFileSync(this.file, 'utf8')
			if (text.length > MAX_FILE_BYTES) throw new Error('too large')
			const parsed = JSON.parse(text) as { projects?: Record<string, unknown> }
			const out: Record<string, Entry> = {}
			for (const [id, value] of Object.entries(parsed.projects ?? {})) {
				if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
				const raw = value as Record<string, unknown>
				const folders = Array.isArray(raw.folders)
					? raw.folders
							.filter((item): item is string => typeof item === 'string')
							.slice(0, MAX_ACCESS_FOLDERS)
					: []
				const entry: Entry = {
					...(raw.computer === false ? { computer: false as const } : {}),
					...(folders.length > 0 ? { folders } : {}),
				}
				if (entry.computer === false || entry.folders) out[id] = entry
			}
			return out
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') this.onError?.(error, 'read')
			return {}
		}
	}
}

/**
 * Writes what an older Namzu reads in step with the record: the computer switch (`project-access.json`)
 * and the active extra folders (`project-folders.json`). A revoked folder is in the record alone.
 */
export function mirrorToOlderFiles(
	record: ProjectRecord,
	files: {
		access: Pick<LegacyAccessMirror, 'setComputer'>
		folders: Pick<ProjectFolderStore, 'view' | 'set'>
	},
): void {
	files.access.setComputer(record.id, record.computer !== false)
	const root = workFolderOf(record)
	if (!root) return
	const before = files.folders.view(root)
	const active = grantedFolders(record)
		.filter((item) => item.state === 'active')
		.map((item) => item.path)
	// A primary folder that left the list stops being the primary.
	const primary = before.primary === root || active.includes(before.primary) ? before.primary : root
	files.folders.set(root, orderedFolders({ ...before, primary, extra: active }))
}

/** The part of the project record this class reads and changes. */
export type AccessRecords = Pick<
	ProjectRecords,
	| 'get'
	| 'addFolder'
	| 'checkFolder'
	| 'removeFolder'
	| 'allowFolder'
	| 'setComputer'
	| 'setStartIn'
	| 'setConversationFolder'
	| 'conversationsIn'
>

export interface ProjectAccessDeps {
	records: AccessRecords
	canonical?: (path: string) => string
	env?: BroadFolderEnv
	isFolder?: (path: string) => boolean
	/** Folder names compare without regard to case (Windows, macOS). */
	caseInsensitive?: boolean
	/** The older files, written in step with the record after every change. */
	mirror?: (record: ProjectRecord) => void
}

/**
 * What one project may do without asking, set on the Environment page and by "Give access to a
 * folder": whether its conversations may drive the computer, which folders Namzu may read, edit
 * and run commands in, which of them new conversations start in, and which folders are switched
 * off. All of it lives in the project record; the older `project-folders.json` and
 * `project-access.json` are written in step through `deps.mirror`. A folder reaches the engine as
 * `--add-dir` when the project's engine starts, and only ever after the person said yes to the
 * exact path main had them pick.
 */
export class ProjectAccess {
	private readonly canonical: (path: string) => string
	private readonly isFolder: (path: string) => boolean
	private readonly insensitive: boolean
	/** Projects whose list changed after their engine started. */
	private readonly stale = new Set<string>()
	private readonly started = new Set<string>()
	constructor(private readonly deps: ProjectAccessDeps) {
		this.canonical = deps.canonical ?? canonicalFolder
		this.insensitive =
			deps.caseInsensitive ?? (process.platform === 'win32' || process.platform === 'darwin')
		this.isFolder =
			deps.isFolder ??
			((path) => {
				try {
					return statSync(path).isDirectory()
				} catch {
					return false
				}
			})
	}

	private record(id: string): ProjectRecord | undefined {
		return this.deps.records.get(id)
	}

	view(projectId: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		const record = this.record(id)
		const own = record ? ownFolderOf(record) : undefined
		const start = record ? startFolderOf(record) : ({ kind: 'files' } as const)
		const startPath = start.kind === 'folder' ? start.path : undefined
		const folders: ProjectAccessFolder[] = []
		if (own)
			folders.push({
				path: own,
				state: 'active',
				own: true,
				...(own === startPath ? { default: true as const } : {}),
				...(existsSync(own) ? {} : { missing: true as const }),
			})
		for (const item of record ? grantedFolders(record) : [])
			folders.push({
				path: item.path,
				state: item.state,
				...(item.path === startPath && record?.startIn !== undefined
					? { default: true as const }
					: item.path === startPath && own === undefined
						? { default: true as const }
						: {}),
				...(existsSync(item.path) ? {} : { missing: true as const }),
			})
		return {
			...(record ? { name: record.name } : {}),
			computer: record?.computer !== false,
			folders,
			start:
				start.kind === 'ask'
					? { kind: 'ask' }
					: start.kind === 'folder'
						? { kind: 'folder', path: start.path }
						: { kind: 'files' },
			limit: MAX_ACCESS_FOLDERS,
			...(this.stale.has(id) ? { restartNeeded: true as const } : {}),
			...(record && isFolderless(record) ? { folderless: true as const } : {}),
		}
	}

	computerAllowed(projectId: string): boolean {
		return this.record(projectId)?.computer !== false
	}

	/** Off revokes every granted folder; On leaves them to be allowed again. */
	setComputer(projectId: unknown, on: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		if (typeof on !== 'boolean') throw new Error('Invalid choice.')
		const before = this.directoriesFor(id)
		const next = this.deps.records.setComputer(id, on)
		this.deps.mirror?.(next)
		if (before.join('\n') !== this.directoriesFor(id).join('\n')) this.noteChanged(id)
		return this.view(id)
	}

	/**
	 * Why a folder the person picked cannot be given, in words; the canonical path when it can. Run
	 * before the consent is shown, so nothing is asked about a folder that cannot be given.
	 */
	check(projectId: unknown, picked: unknown): string {
		const id = readProjectId(projectId)
		const path = this.canonical(readFolderPath(picked))
		if (!this.isFolder(path)) throw new ExpectedHostAnswer('That is not a folder.')
		const env: BroadFolderEnv = this.deps.env ?? {
			platform: process.platform,
			home: process.env.HOME ?? process.env.USERPROFILE ?? '',
			env: process.env,
		}
		if (classifyBroadFolder(path, env, this.canonical))
			throw new ExpectedHostAnswer(
				'That folder is too broad to use without asking. Choose a folder for this work.',
			)
		const record = this.record(id)
		if (!record) throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		if (record.computer === false)
			throw new ExpectedHostAnswer('Turn on “Your computer” first, then give access to a folder.')
		this.deps.records.checkFolder(id, path, this.insensitive)
		return path
	}

	/**
	 * The folder to offer for paths a request reaches outside the project: the repository holding
	 * them, else the folder they are in, when one folder holds them all and can be given. Undefined
	 * when none can. A folder that does not exist yet is never replaced by one above it, and a
	 * hidden folder of the home folder (where keys and settings live) is never offered.
	 */
	offer(projectId: string, paths: readonly string[]): string | undefined {
		const folders: string[] = []
		for (const path of paths) {
			if (!isAbsolute(path)) return undefined
			const at = this.isFolder(path) ? path : dirname(path)
			if (!this.isFolder(at)) return undefined
			folders.push(this.canonical(at))
		}
		const [first] = folders
		if (first === undefined) return undefined
		let repository: string | undefined
		for (let at = first; ; at = dirname(at)) {
			if (existsSync(join(at, '.git'))) {
				repository = at
				break
			}
			if (dirname(at) === at) break
		}
		const home = this.deps.env?.home ?? process.env.HOME ?? process.env.USERPROFILE ?? ''
		for (const candidate of repository ? [repository, first] : [first]) {
			const fromHome = home ? relative(this.canonical(home), candidate) : ''
			if (fromHome.startsWith('.') && !fromHome.startsWith('..')) continue
			if (
				!folders.every((folder) => {
					const rest = relative(candidate, folder)
					return rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
				})
			)
				continue
			try {
				return this.check(projectId, candidate)
			} catch {
				// Too broad, already covered, or the list is full: try the smaller one.
			}
		}
		return undefined
	}

	/**
	 * Gives the project a folder main has just had the person pick and confirm. Refused, in words,
	 * when it is not a folder, is a broad one (a drive, the home folder, a system folder), is
	 * already covered, or the list is full. Broad folders are refused outright.
	 */
	add(projectId: unknown, picked: unknown, options?: { exact?: boolean }): ProjectAccessView {
		const id = readProjectId(projectId)
		const path = this.check(id, picked)
		// The consent named this exact path; a folder that became a link since leads somewhere else.
		if (options?.exact && path !== picked)
			throw new ExpectedHostAnswer('That folder changed since you chose it. Choose it again.')
		const next = this.deps.records.addFolder(id, path, this.insensitive)
		this.deps.mirror?.(next)
		this.noteChanged(id)
		return this.view(id)
	}

	/** Approves a folder that was switched off. */
	allow(projectId: unknown, path: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		if (typeof path !== 'string') throw new Error('Invalid folder.')
		const next = this.deps.records.allowFolder(id, path)
		this.deps.mirror?.(next)
		this.noteChanged(id)
		return this.view(id)
	}

	/** Takes off the entry named exactly `path`; one that is not listed is refused. */
	remove(projectId: unknown, path: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		if (typeof path !== 'string') throw new Error('Invalid folder.')
		const next = this.deps.records.removeFolder(id, path)
		this.deps.mirror?.(next)
		this.noteChanged(id)
		return this.view(id)
	}

	/** Where new conversations start: `ask`, a folder, or `natural` for the project's own choice. */
	setStart(projectId: unknown, value: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		if (value !== 'ask' && value !== 'natural' && typeof value !== 'string')
			throw new Error('Invalid choice.')
		const next = this.deps.records.setStartIn(id, value === 'natural' ? null : (value as string))
		this.deps.mirror?.(next)
		return this.view(id)
	}

	/** The conversations set to work in `path` (or in anything when `path` is undefined and the computer went off). */
	conversationsUsing(projectId: string, path: string | undefined): string[] {
		const record = this.record(projectId)
		if (!record) return []
		if (path !== undefined)
			return this.deps.records.conversationsIn(projectId, path, this.insensitive)
		const own = ownFolderOf(record)
		return Object.entries(record.conversationFolders ?? {})
			.filter(([, folder]) => folder !== own)
			.map(([id]) => id)
	}

	/** The folders that exist now, for the engine's start. Missing ones are left out, not dropped. */
	directoriesFor(projectId: string): string[] {
		const record = this.record(projectId)
		return record ? activeDirectories(record).filter((path) => this.isFolder(path)) : []
	}

	/** The project's engine started with the list as it is now. */
	engineStarted(projectId: string): void {
		this.started.add(projectId)
		this.stale.delete(projectId)
	}

	/** A project left Namzu: what was noted about its engine goes too. */
	forget(projectId: string): void {
		this.stale.delete(projectId)
		this.started.delete(projectId)
	}

	private noteChanged(projectId: string): void {
		if (this.started.has(projectId)) this.stale.add(projectId)
	}
}

/**
 * What the operator asks about a project's environment: whether it is paused, whether it may drive
 * the computer, which extra folders its engine starts with, and where a finished turn's tokens go.
 * Every member is optional in the operator's options, so a test that wires none changes nothing.
 */
export interface ProjectEnvironmentHooks {
	paused(projectId: string): boolean
	computerAllowed(projectId: string): boolean
	directories(projectId: string): string[]
	engineStarted(projectId: string): void
	turnTokens(
		projectId: string,
		conversationId: string,
		tokens: import('../shared/usage-protocol.js').TurnTokens,
	): void
}
