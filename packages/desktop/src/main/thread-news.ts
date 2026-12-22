import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import { MAX_THREAD_NEWS, type ThreadNews, readThreadNews } from '../shared/thread-news.js'

const FILE_VERSION = 1
const MAX_FILE_BYTES = 1024 * 1024
const MAX_CONVERSATIONS = 200

/**
 * The thread lines written in chats, kept in `thread-news.json` so they survive a restart. It is a
 * file of its own: an older Namzu refuses a conversation record with a field it does not know.
 * Without a file path the lines last as long as the app.
 */
export class ThreadNewsStore {
	private readonly lines: Map<string, ThreadNews[]>
	constructor(
		private readonly file?: string,
		private readonly onError?: (error: unknown) => void,
	) {
		this.lines = this.read()
	}
	of(sessionId: string): readonly ThreadNews[] {
		return this.lines.get(sessionId) ?? []
	}
	add(sessionId: string, news: readonly ThreadNews[]): void {
		if (news.length === 0) return
		const next = [...this.of(sessionId), ...news].slice(-MAX_THREAD_NEWS)
		this.lines.delete(sessionId)
		this.lines.set(sessionId, next)
		for (const oldest of this.lines.keys()) {
			if (this.lines.size <= MAX_CONVERSATIONS) break
			this.lines.delete(oldest)
		}
		this.save()
	}
	/** Removes a conversation's lines and returns them. */
	take(sessionId: string): readonly ThreadNews[] {
		const held = this.of(sessionId)
		if (this.lines.delete(sessionId)) this.save()
		return held
	}
	private save(): void {
		if (!this.file) return
		try {
			mkdirSync(dirname(this.file), { recursive: true })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(
				temporary,
				JSON.stringify({ version: FILE_VERSION, conversations: Object.fromEntries(this.lines) }),
				{ mode: 0o600 },
			)
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			this.onError?.(error)
		}
	}
	private read(): Map<string, ThreadNews[]> {
		const found = new Map<string, ThreadNews[]>()
		if (!this.file) return found
		try {
			const text = readFileSync(this.file, 'utf8')
			if (text.length > MAX_FILE_BYTES) throw new Error('too large')
			const parsed = JSON.parse(text) as { conversations?: Record<string, unknown> }
			for (const [id, rows] of Object.entries(parsed.conversations ?? {})) {
				if (!Array.isArray(rows) || id.length > 200) continue
				const news = rows.flatMap((row) => readThreadNews(row) ?? []).slice(-MAX_THREAD_NEWS)
				if (news.length > 0) found.set(id, news)
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') this.onError?.(error)
		}
		return found
	}
}
