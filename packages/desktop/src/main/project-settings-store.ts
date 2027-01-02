import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import {
	type ProjectIcon,
	type ProjectSettings,
	projectSettingsPatch,
	storedProjectSettings,
} from '../shared/project-settings-protocol.js'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 1024 * 1024

/**
 * The project settings Desktop 0.8.105 does not know. It drops them from every project when it
 * next saves the file, so they are kept in a file beside it that it never opens.
 */
const KEPT_APART = ['permissionMode'] as const satisfies readonly (keyof ProjectSettings)[]

const apartFile = (file: string): string => file.replace(/\.json$/, '-more.json')

export interface ProjectSettingsStoreOptions {
	file: string
	/** Called after a change was saved. */
	onChange?: (projectId: string, settings: ProjectSettings) => void
	onError?: (error: unknown, operation: 'read' | 'write') => void
	onDamaged?: (movedAside: boolean) => void
}

/**
 * Per-project settings in a file of their own beside `projects.json`. A missing or damaged file
 * reads as empty; a damaged one is first moved aside as `.bad`. Writes are atomic, and a failed
 * write leaves the values unchanged. The settings an older app does not know are in
 * `project-settings-more.json` (`KEPT_APART`).
 */
export class ProjectSettingsStore {
	private current: Record<string, ProjectSettings>

	constructor(private readonly options: ProjectSettingsStoreOptions) {
		this.current = this.read()
	}

	get(projectId: string): ProjectSettings {
		return structuredClone(this.current[projectId] ?? {})
	}

	/** Projects whose settings have this key set to true (the sidebar's pinned or archived lists). */
	idsWith(key: 'pinned' | 'archived' | 'paused'): string[] {
		return Object.entries(this.current)
			.filter(([, settings]) => settings[key] === true)
			.map(([id]) => id)
	}

	/** The icon of every project that chose one. */
	icons(): Record<string, ProjectIcon> {
		return Object.fromEntries(
			Object.entries(this.current).flatMap(([id, { icon }]) => (icon ? [[id, { ...icon }]] : [])),
		)
	}

	patch(projectId: string, change: unknown): ProjectSettings {
		if (typeof projectId !== 'string' || !projectId) throw new Error('This project is not known.')
		const changes = projectSettingsPatch(change)
		const before = this.current[projectId] ?? {}
		const next: Record<string, unknown> = { ...before }
		for (const [key, value] of Object.entries(changes)) {
			if (value === null) next[key] = undefined
			else next[key] = value
		}
		const cleaned = JSON.parse(JSON.stringify(next)) as ProjectSettings
		if (JSON.stringify(cleaned) === JSON.stringify(before)) return this.get(projectId)
		const all = { ...this.current }
		if (Object.keys(cleaned).length === 0) delete all[projectId]
		else all[projectId] = cleaned
		this.write(all)
		this.current = all
		this.options.onChange?.(projectId, structuredClone(cleaned))
		return this.get(projectId)
	}

	/** Forget a removed project's settings. */
	forget(projectId: string): void {
		if (!this.current[projectId]) return
		const all = { ...this.current }
		delete all[projectId]
		this.write(all)
		this.current = all
	}

	private write(all: Record<string, ProjectSettings>): void {
		const main: Record<string, ProjectSettings> = {}
		const apart: Record<string, Record<string, unknown>> = {}
		for (const [id, settings] of Object.entries(all)) {
			const rest: ProjectSettings = { ...settings }
			for (const key of KEPT_APART) {
				if (rest[key] === undefined) continue
				apart[id] = { ...apart[id], [key]: rest[key] }
				delete rest[key]
			}
			if (Object.keys(rest).length) main[id] = rest
		}
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			// The file beside first: a value leaves the settings file only once it is on disk there.
			this.replace(apartFile(this.options.file), apart)
			this.replace(this.options.file, main)
		} catch (error) {
			this.options.onError?.(error, 'write')
			throw new Error('Namzu could not save this setting. Check that its data folder is writable.')
		}
	}

	private replace(file: string, projects: object): void {
		const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
		writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, projects }), { mode: 0o600 })
		renameResilientSync(temporary, file, { cleanup: true })
	}

	private stored(file: string): Record<string, unknown> {
		const value = readStoredFile({
			file,
			parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
			onDamaged: (movedAside) => this.options.onDamaged?.(movedAside),
			onUnreadable: (error) => this.options.onError?.(error, 'read'),
		})
		const projects =
			value && typeof value === 'object' ? (value as { projects?: unknown }).projects : undefined
		if (!projects || typeof projects !== 'object' || Array.isArray(projects)) return {}
		return projects as Record<string, unknown>
	}

	private read(): Record<string, ProjectSettings> {
		const main = this.stored(this.options.file)
		const apart = this.stored(apartFile(this.options.file))
		const out: Record<string, ProjectSettings> = {}
		for (const id of new Set([...Object.keys(main), ...Object.keys(apart)])) {
			const beside = storedProjectSettings(apart[id])
			const more: Record<string, unknown> = {}
			for (const key of KEPT_APART) if (beside[key] !== undefined) more[key] = beside[key]
			// A value still in the settings file is one a build saved there, before it was kept apart.
			const settings: ProjectSettings = { ...more, ...storedProjectSettings(main[id]) }
			if (Object.keys(settings).length) out[id] = settings
		}
		return out
	}
}
