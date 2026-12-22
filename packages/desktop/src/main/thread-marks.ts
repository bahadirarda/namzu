import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import type { ThreadMark, ThreadMarkChange, ThreadMarks } from '../shared/project-threads.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 1024 * 1024
const MAX_PROJECTS = 100
const MAX_THREADS = 500

const time = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined

/**
 * When the person last looked at each thread of a project and which they resolved, kept in
 * `thread-marks.json`. Without a file path the marks last as long as the app.
 */
export class ThreadMarkStore {
	private since = 0
	private readonly projects = new Map<string, Map<string, ThreadMark>>()
	private loaded = false

	constructor(
		private readonly file?: string,
		private readonly onError?: (error: unknown) => void,
		private readonly now: () => number = Date.now,
	) {}

	view(projectId: string): ThreadMarks {
		this.load()
		return { since: this.since, threads: Object.fromEntries(this.projects.get(projectId) ?? []) }
	}

	mark(projectId: string, name: string, change: ThreadMarkChange): ThreadMarks {
		this.load()
		const threads = this.projects.get(projectId) ?? new Map<string, ThreadMark>()
		const held = threads.get(name)
		// Reopening keeps only when it was seen.
		const next: ThreadMark =
			change.resolved === false ? { ...(held?.seenAt ? { seenAt: held.seenAt } : {}) } : { ...held }
		if (change.seen || change.resolved === true) next.seenAt = this.now()
		if (change.resolved === true) next.resolvedAt = this.now()
		// The newest mark goes last, so the oldest is the one dropped at the bound.
		threads.delete(name)
		threads.set(name, next)
		for (const oldest of threads.keys()) {
			if (threads.size <= MAX_THREADS) break
			threads.delete(oldest)
		}
		this.projects.delete(projectId)
		this.projects.set(projectId, threads)
		for (const oldest of this.projects.keys()) {
			if (this.projects.size <= MAX_PROJECTS) break
			this.projects.delete(oldest)
		}
		this.save()
		return this.view(projectId)
	}

	private load(): void {
		if (this.loaded) return
		this.loaded = true
		let missing = !this.file
		if (this.file)
			try {
				const text = readFileSync(this.file, 'utf8')
				if (text.length > MAX_FILE_BYTES) throw new Error('too large')
				const parsed = JSON.parse(text) as {
					since?: unknown
					projects?: Record<string, Record<string, { seenAt?: unknown; resolvedAt?: unknown }>>
				}
				this.since = time(parsed.since) ?? 0
				for (const [projectId, rows] of Object.entries(parsed.projects ?? {})) {
					const threads = new Map<string, ThreadMark>()
					for (const [name, row] of Object.entries(rows ?? {})) {
						const seenAt = time(row?.seenAt)
						const resolvedAt = time(row?.resolvedAt)
						threads.set(name, {
							...(seenAt ? { seenAt } : {}),
							...(resolvedAt ? { resolvedAt } : {}),
						})
					}
					if (threads.size > 0) this.projects.set(projectId, threads)
				}
			} catch (error) {
				if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') missing = true
				else this.onError?.(error)
			}
		if (this.since > 0) return
		// The first run with marks: what finished before today is not news.
		this.since = this.now()
		if (missing) this.save()
	}

	private save(): void {
		if (!this.file) return
		try {
			mkdirSync(dirname(this.file), { recursive: true })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(
				temporary,
				JSON.stringify({
					version: FILE_VERSION,
					since: this.since,
					projects: Object.fromEntries(
						[...this.projects].map(([id, threads]) => [id, Object.fromEntries(threads)]),
					),
				}),
				{ mode: 0o600 },
			)
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			this.onError?.(error)
		}
	}
}
