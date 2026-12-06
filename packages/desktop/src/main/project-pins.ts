import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import { MAX_PINNED_PROJECTS, normalizePinnedFolders } from '../shared/project-pins-protocol.js'
import { parseJsonShape, readStoredFile } from './damaged-files.js'

export interface ProjectPinsOptions {
	file: string
	/** Called when the file was unreadable or damaged; pins then start empty. */
	onProblem?: (error: unknown) => void
}

/**
 * Which project folders the person pinned to the top of the sidebar. Keyed by the folder, not by
 * the project's id, so a project removed and added again keeps its place. One small JSON file.
 */
export class ProjectPins {
	private pinned: string[]

	constructor(private readonly options: ProjectPinsOptions) {
		const value = readStoredFile({
			file: options.file,
			parse: (text) => parseJsonShape(text, 'object', 64 * 1024),
			onDamaged: () => options.onProblem?.(new Error('The pinned projects file was damaged.')),
			onUnreadable: (error) => options.onProblem?.(error),
		})
		this.pinned = normalizePinnedFolders((value as { pinned?: unknown } | undefined)?.pinned)
	}

	list(): string[] {
		return [...this.pinned]
	}

	/** Sets one folder's state and writes the file; a failed write leaves the earlier state. */
	set(folder: string, pinned: boolean): string[] {
		const has = this.pinned.includes(folder)
		if (has === pinned) return this.list()
		if (pinned && this.pinned.length >= MAX_PINNED_PROJECTS)
			throw new Error('Too many pinned projects. Unpin one first.')
		const next = pinned ? [...this.pinned, folder] : this.pinned.filter((item) => item !== folder)
		try {
			mkdirSync(dirname(this.options.file), { recursive: true, mode: 0o700 })
			const temporary = `${this.options.file}.${process.pid}.${randomUUID()}.tmp`
			writeFileSync(temporary, JSON.stringify({ version: 1, pinned: next }), { mode: 0o600 })
			renameResilientSync(temporary, this.options.file, { cleanup: true })
		} catch (error) {
			this.options.onProblem?.(error)
			throw new Error('Namzu could not save the pin. Check that its data folder is writable.')
		}
		this.pinned = next
		return this.list()
	}
}
