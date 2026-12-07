import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	MAX_ACCESS_FOLDERS,
	type ProjectAccessView,
	readFolderPath,
	readProjectId,
} from '../shared/project-usage-protocol.js'
import { type BroadFolderEnv, canonicalFolder, classifyBroadFolder } from './folder-access.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 2 * 1024 * 1024

interface Entry {
	/** `false` only when the person turned the computer off for this project. */
	computer?: false
	folders?: string[]
}

export interface ProjectAccessDeps {
	canonical?: (path: string) => string
	env?: BroadFolderEnv
	isFolder?: (path: string) => boolean
	onError?: (error: unknown, operation: 'read' | 'write') => void
	/** True for a project that has no folder of its own. */
	folderless?: (projectId: string) => boolean
	/**
	 * Where the extra folders live when another list already owns them (the Edit project dialog's).
	 * With it, this class keeps only the computer choice and every folder read or write goes there,
	 * so the two pages can never show two different lists.
	 */
	folders?: {
		list(projectId: string): string[]
		set(projectId: string, folders: string[]): void
	}
}

/**
 * What one project may do without asking, set on the Environment page: whether its conversations may
 * drive the computer, and which extra folders Namzu may read and edit there. Kept in a file of its
 * own (`project-access.json`), keyed by project. The folders reach the engine as `--add-dir` when
 * the project's engine starts, so an added folder only ever comes from the folder dialog main
 * opened, never from a path the page sent.
 */
export class ProjectAccess {
	private entries: Record<string, Entry>
	private readonly canonical: (path: string) => string
	private readonly isFolder: (path: string) => boolean
	/** Projects whose list changed after their engine started. */
	private readonly stale = new Set<string>()
	private readonly started = new Set<string>()
	constructor(
		private readonly file: string,
		private readonly deps: ProjectAccessDeps = {},
	) {
		this.canonical = deps.canonical ?? canonicalFolder
		this.isFolder =
			deps.isFolder ??
			((path) => {
				try {
					return statSync(path).isDirectory()
				} catch {
					return false
				}
			})
		this.entries = this.read()
	}

	private foldersOf(id: string): string[] {
		return this.deps.folders ? this.deps.folders.list(id) : (this.entries[id]?.folders ?? [])
	}

	private putFolders(id: string, entry: Entry, folders: string[]): void {
		if (this.deps.folders) this.deps.folders.set(id, folders)
		else if (folders.length > 0) entry.folders = folders
		else delete entry.folders
		this.put(id, entry)
	}

	view(projectId: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		const entry = this.entries[id] ?? {}
		return {
			computer: entry.computer !== false,
			folders: this.foldersOf(id).map((path) => ({
				path,
				...(existsSync(path) ? {} : { missing: true as const }),
			})),
			...(this.stale.has(id) ? { restartNeeded: true as const } : {}),
			...(this.deps.folderless?.(id) ? { folderless: true as const } : {}),
		}
	}

	computerAllowed(projectId: string): boolean {
		return this.entries[projectId]?.computer !== false
	}

	setComputer(projectId: unknown, on: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		if (typeof on !== 'boolean') throw new Error('Invalid choice.')
		const entry = { ...(this.entries[id] ?? {}) }
		if (on) delete entry.computer
		else entry.computer = false
		this.put(id, entry)
		return this.view(id)
	}

	/**
	 * Adds a folder main has just had the person pick. Refused, in words, when it is not a folder,
	 * is already listed, is a broad one (a drive, the home folder, a system folder) or the list is
	 * full. Broad folders are refused outright: nothing here can widen access to them.
	 */
	add(projectId: unknown, picked: unknown, projectPath?: string): ProjectAccessView {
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
		if (projectPath !== undefined && this.canonical(projectPath) === path)
			throw new ExpectedHostAnswer('This project’s own folder is always available.')
		const entry = { ...(this.entries[id] ?? {}) }
		const folders = this.foldersOf(id)
		if (folders.includes(path)) throw new ExpectedHostAnswer('That folder is already on the list.')
		if (folders.length >= MAX_ACCESS_FOLDERS)
			throw new ExpectedHostAnswer(`Up to ${MAX_ACCESS_FOLDERS} folders can be listed.`)
		this.putFolders(id, entry, [...folders, path])
		this.noteChanged(id)
		return this.view(id)
	}

	/** Takes off the entry named exactly `path`; one that is not listed is refused. */
	remove(projectId: unknown, path: unknown): ProjectAccessView {
		const id = readProjectId(projectId)
		if (typeof path !== 'string') throw new Error('Invalid folder.')
		const entry = { ...(this.entries[id] ?? {}) }
		const folders = this.foldersOf(id)
		if (!folders.includes(path))
			throw new ExpectedHostAnswer('That folder is no longer on the list.')
		const rest = folders.filter((item) => item !== path)
		this.putFolders(id, entry, rest)
		this.noteChanged(id)
		return this.view(id)
	}

	/** The folders that exist now, for the engine's start. Missing ones are left out, not dropped. */
	directoriesFor(projectId: string): string[] {
		return this.foldersOf(projectId).filter((path) => this.isFolder(path))
	}

	/** The project's engine started with the list as it is now. */
	engineStarted(projectId: string): void {
		this.started.add(projectId)
		this.stale.delete(projectId)
	}

	/** A project left Namzu: what was set for it goes too. */
	forget(projectId: string): void {
		if (!(projectId in this.entries)) return
		const next = { ...this.entries }
		delete next[projectId]
		this.entries = next
		this.save()
		this.stale.delete(projectId)
		this.started.delete(projectId)
	}

	private noteChanged(projectId: string): void {
		if (this.started.has(projectId)) this.stale.add(projectId)
	}

	private put(projectId: string, entry: Entry): void {
		const next = { ...this.entries }
		if (entry.computer === undefined && (entry.folders?.length ?? 0) === 0) delete next[projectId]
		else next[projectId] = entry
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
			this.deps.onError?.(error, 'write')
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
			if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') this.deps.onError?.(error, 'read')
			return {}
		}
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
