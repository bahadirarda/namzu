/**
 * The files a folder's conversations produced, for the app's Library. They come from the receipts
 * each conversation's log keeps (a write, an edit, a file handed over), the same ones its Outputs
 * list is drawn from: nothing here looks through the disk for files. A reply that was taken back or
 * undone produced none.
 */

import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { type SessionId, type SessionRecord, asSessionId } from '@namzu/sdk'
import { type Manifest, type ManifestEntry, readManifests } from '../../checkpoints/manifest.js'
import { readCheckoutRecord } from '../worktrees/conversation-checkout.js'
import {
	type CliSessions,
	conversationDir,
	displayTitleOf,
	readConversationRecords,
	withdrawnTurns,
} from './store.js'

export interface LibraryFile {
	/** Absolute. */
	path: string
	/** The conversation that wrote it last. */
	sessionId: string
	title: string
	archived: boolean
	/** When that conversation last wrote it or handed it over. */
	at: string
	/** Where a handed-over path led when it was handed over. */
	real?: string
	size?: number
	modified?: string
	/** Nothing is at that path any more: moved or deleted since. */
	missing?: true
}

/** The most conversations of one folder that are read, newest first. */
const CONVERSATIONS = 500
/** The most files one answer holds, newest first. */
export const LIBRARY_FILES_MAX = 1_000

interface Receipts {
	readonly title: string
	/** The worktree of its own the conversation worked in, when it had one. */
	readonly copy?: { readonly path: string; readonly repoRoot: string }
	/** Path as the receipt names it, to its last receipt. */
	readonly files: ReadonlyMap<string, Receipt>
}

interface Receipt {
	readonly at: string
	/** Where a handed-over path led when it was handed over, links followed. */
	readonly real?: string
}

/** By conversation and the head of its log: an unchanged log is not read again. */
const kept = new Map<string, Receipts>()
const KEPT_MAX = 2_000

/** The paths one finished call's receipt names as written or handed over. */
export function receiptPaths(record: SessionRecord): { path: string; real?: string }[] {
	if (record.type !== 'tool_completed' || record.isError || record.skipped !== undefined) return []
	const facts = record.facts as
		| { kind?: unknown; path?: unknown; operation?: unknown; files?: unknown }
		| undefined
	if (facts?.kind === 'shared')
		return Array.isArray(facts.files)
			? facts.files.flatMap((file) => {
					const { path, real } = (file ?? {}) as { path?: unknown; real?: unknown }
					if (typeof path !== 'string') return []
					return [{ path, ...(typeof real === 'string' ? { real } : {}) }]
				})
			: []
	const written = facts?.kind === 'write' || facts?.kind === 'edit' ? facts : undefined
	// A call that left the file as it was made nothing.
	if (written?.operation === 'unchanged') return []
	const named = typeof written?.path === 'string' ? written.path : undefined
	// The whole path, when the receipt has it: a shortened one reads differently from each folder.
	if (named !== undefined && isAbsolute(named)) return [{ path: named }]
	const shown = (
		record.outputTruncated === true
			? record.savedPresentation
			: (record.presentation ?? record.savedPresentation)
	) as { kind?: unknown; path?: unknown } | undefined
	if (shown?.kind === 'diff' && typeof shown.path === 'string') return [{ path: shown.path }]
	return named === undefined ? [] : [{ path: named }]
}

/**
 * What left nothing behind: replies undone whole, and single files of a reply that an undo took
 * back or whose own edits cancel out, as the Outputs pane leaves them out.
 */
export interface Undone {
	readonly turns: ReadonlySet<string>
	readonly files: ReadonlyMap<string, ReadonlySet<string>>
}

const NOTHING_UNDONE: Undone = { turns: new Set(), files: new Map() }

/** The receipts of one log, without the replies that were taken back or undone. */
export function receiptsIn(
	records: readonly SessionRecord[],
	undone: Undone = NOTHING_UNDONE,
): Map<string, Receipt> {
	const withdrawn = withdrawnTurns(records)
	const files = new Map<string, Receipt>()
	for (const record of records) {
		if (record.type !== 'tool_completed') continue
		if (withdrawn.has(record.turnId) || undone.turns.has(record.turnId)) continue
		// A file handed over is a result whatever its edits came to.
		const facts = record.facts as { kind?: unknown } | undefined
		const back = facts?.kind === 'shared' ? undefined : undone.files.get(record.turnId)
		for (const { path, real } of receiptPaths(record))
			if (path && !back?.has(path)) files.set(path, { at: record.ts, ...(real ? { real } : {}) })
	}
	return files
}

/** The paths one reply left as it found them. */
function cancelledOut(manifest: Manifest): string[] {
	const sides = new Map<string, { first: ManifestEntry; last: ManifestEntry; done: boolean }>()
	for (const entry of manifest.entries) {
		const seen = sides.get(entry.path)
		sides.set(entry.path, {
			first: seen?.first ?? entry,
			last: entry,
			done: (seen?.done ?? true) && entry.state === 'done',
		})
	}
	return [...sides]
		.filter(([, { first, last, done }]) => done && first.before?.sha256 === last.after?.sha256)
		.map(([path]) => path)
}

async function undoneIn(s: CliSessions, sessionId: SessionId): Promise<Undone> {
	// Read only: opening the history would settle and expire it.
	const { manifests } = await readManifests(s.paths.fileHistory({ sessionId }))
	return {
		turns: new Set(manifests.filter((m) => m.status === 'undone').map((m) => m.turnId)),
		files: new Map(
			manifests.map((m) => [
				m.turnId,
				new Set([
					...(m.status === 'partially_undone' ? (m.undone?.files ?? []) : []),
					...cancelledOut(m),
				]),
			]),
		),
	}
}

async function receiptsOf(s: CliSessions, sessionId: SessionId): Promise<Receipts | null> {
	const read = await readConversationRecords(s, sessionId, 'tolerant')
	if (!read || read.started.projectId !== s.projectId) return null
	if (read.started.tenantId !== undefined && read.started.tenantId !== s.tenantId) return null
	const files = receiptsIn(read.records, await undoneIn(s, sessionId))
	const checkout = readCheckoutRecord(conversationDir(s, sessionId))
	return {
		title: displayTitleOf(read),
		...(checkout ? { copy: { path: checkout.path, repoRoot: checkout.repoRoot } } : {}),
		files,
	}
}

/** An undo writes no line to the log, so the history's own folder says whether one happened. */
async function undoStamp(s: CliSessions, sessionId: SessionId): Promise<number> {
	try {
		return (await stat(join(s.paths.fileHistory({ sessionId }), 'turns'))).mtimeMs
	} catch {
		return 0
	}
}

/**
 * The files of one folder's conversations, archived ones too, newest first. `folder` is the one the
 * conversations work in, which a receipt may name a file from.
 */
export async function libraryFiles(s: CliSessions, folder: string): Promise<LibraryFile[]> {
	const rows = (
		await s.index.listSessions({ slug: s.slug, rootsOnly: true, includeArchived: true })
	)
		.filter((row) => row.projectId === s.projectId)
		.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
		.slice(0, CONVERSATIONS)
	const newest = new Map<string, Omit<LibraryFile, 'size' | 'modified' | 'missing'>>()
	for (const row of rows) {
		const sessionId = asSessionId(row.id)
		const key = `${row.id}:${row.headSha256}:${await undoStamp(s, sessionId)}`
		let receipts = kept.get(key)
		if (!receipts) {
			const read = await receiptsOf(s, sessionId).catch(() => null)
			if (!read) continue
			receipts = read
			kept.set(key, receipts)
			if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value as string)
		}
		// In a worktree the conversation worked in the same folder of the copy.
		const worked = receipts.copy
			? join(receipts.copy.path, relative(receipts.copy.repoRoot, folder))
			: folder
		for (const [named, { at, real }] of receipts.files) {
			const path = resolve(worked, named)
			const before = newest.get(path)
			if (before && before.at >= at) continue
			newest.set(path, {
				path,
				sessionId: row.id,
				title: receipts.title,
				archived: row.archived,
				at,
				...(real ? { real } : {}),
			})
		}
	}
	const chosen = [...newest.values()]
		.sort((a, b) => b.at.localeCompare(a.at))
		.slice(0, LIBRARY_FILES_MAX)
	return Promise.all(
		chosen.map(async (file): Promise<LibraryFile> => {
			try {
				const info = await stat(file.path)
				if (!info.isFile()) return { ...file, missing: true }
				// A handed-over link that leads elsewhere now is not the file that was handed over.
				if (file.real !== undefined && (await realpath(file.path)) !== file.real)
					return { ...file, missing: true }
				return { ...file, size: info.size, modified: info.mtime.toISOString() }
			} catch {
				return { ...file, missing: true }
			}
		}),
	)
}
