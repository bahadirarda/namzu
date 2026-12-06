import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import {
	type ProjectSettings,
	projectSettingsPatch,
	storedProjectSettings,
} from '../shared/project-settings-protocol.js'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 1024 * 1024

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
 * write leaves the values unchanged.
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
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			const temporary = `${this.options.file}.${process.pid}.${randomUUID()}.tmp`
			writeFileSync(temporary, JSON.stringify({ version: FILE_VERSION, projects: all }), {
				mode: 0o600,
			})
			renameResilientSync(temporary, this.options.file, { cleanup: true })
		} catch (error) {
			this.options.onError?.(error, 'write')
			throw new Error('Namzu could not save this setting. Check that its data folder is writable.')
		}
	}

	private read(): Record<string, ProjectSettings> {
		const value = readStoredFile({
			file: this.options.file,
			parse: (text) => parseJsonShape(text, 'object', MAX_FILE_BYTES),
			onDamaged: (movedAside) => this.options.onDamaged?.(movedAside),
			onUnreadable: (error) => this.options.onError?.(error, 'read'),
		})
		const projects =
			value && typeof value === 'object' ? (value as { projects?: unknown }).projects : undefined
		if (!projects || typeof projects !== 'object' || Array.isArray(projects)) return {}
		const out: Record<string, ProjectSettings> = {}
		for (const [id, entry] of Object.entries(projects)) {
			const settings = storedProjectSettings(entry)
			if (Object.keys(settings).length) out[id] = settings
		}
		return out
	}
}
