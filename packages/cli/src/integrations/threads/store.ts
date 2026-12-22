import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isEntityId, resolveNamzuHome, slugForCwd } from '@namzu/sdk'
import { atomicWrite } from '../extensions/store.js'
import { THREAD_COPIES_KEPT, readThreadCopy } from './copies.js'
import type { ThreadEntry, ThreadStatus, ThreadStorePort } from './scheduler.js'

/**
 * Where a project's thread records live: `<namzu home>/projects/<slug of the project's folder>/threads.json`,
 * beside the project's conversations, so the records and the conversations they point at move and are
 * removed together. One file, rewritten whole and atomically at each change; a thread record is small
 * (the brief, the state, the totals), and the transcripts stay in the conversation logs.
 */
export function threadsFileFor(cwd: string, home: string = resolveNamzuHome()): string {
	return join(home, 'projects', slugForCwd(cwd), 'threads.json')
}

const STATUSES: ReadonlySet<string> = new Set<ThreadStatus>([
	'queued',
	'running',
	'paused',
	'waiting-limit',
	'interrupted',
	'done',
	'failed',
	'stopped',
])

const text = (value: unknown, limit: number): string | undefined =>
	typeof value === 'string' && value.length <= limit ? value : undefined
const count = (value: unknown): number =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
const names = (value: unknown): string[] =>
	Array.isArray(value)
		? value.filter((item): item is string => typeof item === 'string' && item.length <= 200)
		: []

/** One record as read from disk, or undefined when it is not one: a damaged record never crashes a start. */
export function readThreadEntry(raw: unknown): ThreadEntry | undefined {
	if (typeof raw !== 'object' || raw === null) return undefined
	const row = raw as Record<string, unknown>
	const name = text(row.name, 200)
	const title = text(row.title, 500)
	const projectId = text(row.projectId, 500)
	const prompt = text(row.prompt, 100_000)
	if (!name || !title || !projectId || prompt === undefined) return undefined
	if (typeof row.status !== 'string' || !STATUSES.has(row.status)) return undefined
	const copies = (Array.isArray(row.copies) ? row.copies : [])
		.map(readThreadCopy)
		.filter((copy) => copy !== undefined)
		.slice(-THREAD_COPIES_KEPT)
	const usage = (row.usage ?? {}) as Record<string, unknown>
	const model = text(row.model, 300)
	const effort = text(row.effort, 40)
	const result = text(row.result, 100_000)
	// A damaged value is dropped: the transcript is then found by the saved match, never by a guess.
	const sessionId = isEntityId(row.sessionId, 'session') ? (row.sessionId as string) : undefined
	return {
		name,
		title,
		projectId,
		startedAt: count(row.startedAt),
		prompt,
		...(model ? { model } : {}),
		...(effort ? { effort } : {}),
		followsHelper: row.followsHelper === true,
		after: names(row.after),
		paths: names(row.paths),
		worktree: row.worktree === true,
		...(text(row.helperKey, 500) ? { helperKey: text(row.helperKey, 500) as string } : {}),
		...(sessionId ? { sessionId } : {}),
		...(copies.length > 0 ? { copies } : {}),
		...(row.launched === true ? { launched: true } : {}),
		status: row.status as ThreadStatus,
		waitingOn: names(row.waitingOn),
		...(row.waitReason === 'inputs' ||
		row.waitReason === 'files' ||
		row.waitReason === 'limit' ||
		row.waitReason === 'overview'
			? { waitReason: row.waitReason }
			: {}),
		...(typeof row.resumeAt === 'number' ? { resumeAt: row.resumeAt } : {}),
		...(result !== undefined ? { result } : {}),
		usage: {
			tokens: count(usage.tokens),
			costUsd: count(usage.costUsd),
			turns: count(usage.turns),
		},
		updatedAt: count(row.updatedAt),
	}
}

/** The file store the scheduler persists through. */
export function fileThreadStore(
	file: string,
	onDamaged?: (moved: string) => void,
): ThreadStorePort {
	return {
		load() {
			if (!existsSync(file)) return []
			let parsed: unknown
			try {
				parsed = JSON.parse(readFileSync(file, 'utf8'))
			} catch {
				// A damaged file is moved aside, never overwritten, so nothing is lost silently.
				const moved = `${file}.bad`
				try {
					renameSync(file, moved)
					onDamaged?.(moved)
				} catch {
					// Nothing more to do: the next save writes a fresh file.
				}
				return []
			}
			const rows = (parsed as { threads?: unknown } | null)?.threads
			if (!Array.isArray(rows)) return []
			const entries: ThreadEntry[] = []
			for (const row of rows) {
				const entry = readThreadEntry(row)
				if (entry) entries.push(entry)
			}
			return entries
		},
		save(entries) {
			mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
			atomicWrite(file, `${JSON.stringify({ version: 1, threads: entries }, null, '\t')}\n`)
		},
	}
}
