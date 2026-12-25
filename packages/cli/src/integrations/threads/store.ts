import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isEntityId, resolveNamzuHome, slugForCwd } from '@namzu/sdk'
import { withFileLock } from '../../terminal-setup/state.js'
import { atomicWrite } from '../extensions/store.js'
import { THREAD_COPIES_KEPT, type ThreadCopy, readThreadCopy } from './copies.js'
import type { ThreadOwner } from './owner.js'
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

function readOwner(raw: unknown): ThreadOwner | undefined {
	const row = raw as { pid?: unknown; seenAt?: unknown } | null | undefined
	return typeof row?.pid === 'number' &&
		Number.isSafeInteger(row.pid) &&
		row.pid > 0 &&
		typeof row.seenAt === 'number'
		? { pid: row.pid, seenAt: row.seenAt }
		: undefined
}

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
	const lead = isEntityId(row.lead, 'session') ? (row.lead as string) : undefined
	const owner = readOwner(row.owner)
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
		...(typeof row.linkBy === 'number' ? { linkBy: row.linkBy } : {}),
		...(lead ? { lead } : {}),
		...(owner ? { owner } : {}),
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

/**
 * The same records in a file of their own. An older Namzu rewrites `threads.json` whole, from what
 * it read earlier and only the fields it knows, so a thread saved since then would be gone from it.
 */
const recordsFileFor = (file: string): string => join(dirname(file), 'thread-records.json')

type Row = Record<string, unknown>

const copyList = (value: unknown): ThreadCopy[] =>
	(Array.isArray(value) ? value : []).map(readThreadCopy).filter((copy) => copy !== undefined)

/** Both lists, each folder once, the newest kept. */
const joinCopies = (before: readonly ThreadCopy[], after: readonly ThreadCopy[]): ThreadCopy[] =>
	[...before, ...after.filter((copy) => !before.some((kept) => kept.path === copy.path))].slice(
		-THREAD_COPIES_KEPT,
	)

/** A thread is one record per project: two clients in one folder can each have a thread of a name. */
const keyOf = (entry: ThreadEntry): string => JSON.stringify([entry.projectId, entry.name])

/**
 * One thread as two files have it: the record changed later, with what is only ever added to a
 * record (its conversation, its copies) taken from either.
 */
function joinRows(own: Row, shared: Row): Row {
	const [newer, older] =
		count(shared.updatedAt) > count(own.updatedAt) ? [shared, own] : [own, shared]
	const copies = joinCopies(copyList(older.copies), copyList(newer.copies))
	return {
		...newer,
		...(newer.sessionId === undefined && older.sessionId !== undefined
			? { sessionId: older.sessionId }
			: {}),
		...(newer.linkBy === undefined && older.linkBy !== undefined ? { linkBy: older.linkBy } : {}),
		...(newer.lead === undefined && older.lead !== undefined ? { lead: older.lead } : {}),
		...(copies.length > 0 ? { copies } : {}),
	}
}

/**
 * The file store the scheduler persists through. The terminal and the app can have the same folder
 * open, so a save changes only what this process changed: every other record, and every thread it
 * has never heard of, stays as the files have it.
 */
export function fileThreadStore(
	file: string,
	onDamaged?: (moved: string) => void,
): ThreadStorePort {
	/** Each record as this process last read or wrote it. */
	const known = new Map<string, string>()
	const rowsIn = (path: string): unknown[] => {
		if (!existsSync(path)) return []
		try {
			const rows = (JSON.parse(readFileSync(path, 'utf8')) as { threads?: unknown } | null)?.threads
			return Array.isArray(rows) ? rows : []
		} catch {
			// A damaged file is moved aside, never overwritten, so nothing is lost silently.
			const moved = `${path}.bad`
			try {
				renameSync(path, moved)
				onDamaged?.(moved)
			} catch {
				// Nothing more to do: the next save writes a fresh file.
			}
			return []
		}
	}
	/** Every saved record: what either file holds, so one an older writer dropped is still here. */
	const savedRows = (): Map<string, Row> => {
		const rows = new Map<string, Row>()
		for (const path of [recordsFileFor(file), file])
			for (const row of rowsIn(path)) {
				const entry = readThreadEntry(row)
				if (!entry) continue
				const held = rows.get(keyOf(entry))
				rows.set(keyOf(entry), held ? joinRows(held, row as Row) : (row as Row))
			}
		return rows
	}
	const write = (rows: ReadonlyMap<string, Row>): void => {
		const body = `${JSON.stringify({ version: 1, threads: [...rows.values()] }, null, '\t')}\n`
		// The file of its own first, so no record is only in the file an older Namzu rewrites.
		atomicWrite(recordsFileFor(file), body)
		atomicWrite(file, body)
	}
	/** Whether this process holds the records' lock now: a save inside {@link underLock} keeps it. */
	let locked = false
	const underLock = <T>(step: () => T): T => {
		if (locked) return step()
		return withFileLock(file, () => {
			locked = true
			try {
				return step()
			} finally {
				locked = false
			}
		})
	}
	return {
		exclusive: underLock,
		load() {
			const entries: ThreadEntry[] = []
			for (const row of savedRows().values()) {
				const entry = readThreadEntry(row)
				if (!entry) continue
				entries.push(entry)
				if (!known.has(keyOf(entry))) known.set(keyOf(entry), JSON.stringify(entry))
			}
			return entries
		},
		seen(entry) {
			known.set(keyOf(entry), JSON.stringify(entry))
		},
		save(entries) {
			mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
			underLock(() => {
				const rows = savedRows()
				for (const entry of entries) {
					const key = keyOf(entry)
					const mine = JSON.stringify(entry)
					if (known.get(key) === mine && rows.has(key)) continue
					const copies = joinCopies(copyList(rows.get(key)?.copies), entry.copies ?? [])
					rows.set(key, { ...entry, ...(copies.length > 0 ? { copies } : {}) })
					known.set(key, mine)
				}
				write(rows)
			})
		},
		release(pid) {
			if (!existsSync(file) && !existsSync(recordsFileFor(file))) return
			withFileLock(file, () => {
				const rows = savedRows()
				let released = false
				for (const [key, row] of rows) {
					if (readThreadEntry(row)?.owner?.pid !== pid) continue
					const { owner: _owner, ...rest } = row
					rows.set(key, rest)
					released = true
				}
				if (released) write(rows)
			})
		},
	}
}
