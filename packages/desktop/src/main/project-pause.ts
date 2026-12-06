import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import { readProjectId } from '../shared/project-usage-protocol.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 1024 * 1024

/**
 * Which projects are paused, kept in `project-paused.json` so a pause survives a restart. A paused
 * project has no engine running and takes no new work until it is resumed. The page reads and
 * writes this only through the host, which stops or restarts the engine around each change.
 */
export class ProjectPauseStore {
	private paused: Set<string>
	constructor(
		private readonly file: string,
		private readonly onError?: (error: unknown, operation: 'read' | 'write') => void,
	) {
		this.paused = this.read()
	}
	isPaused(projectId: string): boolean {
		return this.paused.has(projectId)
	}
	ids(): string[] {
		return [...this.paused]
	}
	set(projectId: unknown, paused: boolean): void {
		const id = readProjectId(projectId)
		if (this.paused.has(id) === paused) return
		const next = new Set(this.paused)
		if (paused) next.add(id)
		else next.delete(id)
		this.paused = next
		this.save()
	}
	private save(): void {
		try {
			mkdirSync(dirname(this.file), { recursive: true })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(
				temporary,
				JSON.stringify({ version: FILE_VERSION, paused: [...this.paused] }),
				{
					mode: 0o600,
				},
			)
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			this.onError?.(error, 'write')
		}
	}
	private read(): Set<string> {
		try {
			const text = readFileSync(this.file, 'utf8')
			if (text.length > MAX_FILE_BYTES) throw new Error('too large')
			const parsed = JSON.parse(text) as { paused?: unknown }
			return new Set(
				Array.isArray(parsed.paused)
					? parsed.paused.filter((id): id is string => typeof id === 'string' && id.length <= 200)
					: [],
			)
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') this.onError?.(error, 'read')
			return new Set()
		}
	}
}
