/**
 * What `/diff turn` shows: the files the latest reply changed, compared as
 * they were before it with what it left.
 *
 * Read from the saved file history alone, never from the disk or git, so an
 * edit made since, by the person or a later command, is not counted as the
 * reply's.
 */

import { once } from 'node:events'
import { stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'

import { type Message, type SessionId, type SessionRecord, streamSessionLog } from '@namzu/sdk'
import { structuredPatch } from 'diff'

import type { FileCheckpointStore, LatestTurnFile } from '../checkpoints/store.js'
import { withdrawnTurns } from '../integrations/sessions/store.js'
import {
	BUDGET_NOTICE,
	type ByteBudget,
	type ChangeSet,
	type ChangedFile,
	DIFF_FILE_BYTES,
	DIFF_TOTAL_BYTES,
	REFUSED_NOTICE,
	fileTooLargeNotice,
	isBinary,
	lineEndingsTag,
	printablePath,
	renumbered,
} from './workspace-diff.js'

/** Past this one file's comparison is given up, so the screen still opens. */
const COMPARE_MS = 1000

/** The thread that compares: a hard pair of files then never holds a key press. */
const COMPARER = `
const { parentPort, workerData } = require('node:worker_threads')
const { structuredPatch } = require(workerData.library)
parentPort.on('message', ([before, after]) => {
	parentPort.postMessage(structuredPatch('', '', before, after, '', '', workerData.options))
})
`

type Patch = ReturnType<typeof structuredPatch>

interface Comparer {
	compare(before: string, after: string): Promise<Patch | undefined>
	close(): Promise<unknown>
}

/** The same comparison on this thread, a step at a time, so keys are still read between steps. */
function compareHere(
	before: string,
	after: string,
	signal: AbortSignal | undefined,
): Promise<Patch | undefined> {
	return new Promise((resolve, reject) => {
		const stop = () => reject(signal?.reason)
		signal?.addEventListener('abort', stop, { once: true })
		structuredPatch('', '', before, after, '', '', {
			context: 3,
			timeout: COMPARE_MS,
			callback: (patch: Patch | undefined) => {
				signal?.removeEventListener('abort', stop)
				resolve(patch)
			},
		})
	})
}

/** One comparing thread for the files of one reply, started at the first that needs it. */
function comparer(signal: AbortSignal | undefined): Comparer {
	const options = { context: 3, timeout: COMPARE_MS }
	let worker: Worker | undefined
	return {
		async compare(before, after) {
			signal?.throwIfAborted()
			try {
				worker ??= new Worker(COMPARER, {
					eval: true,
					workerData: {
						library: createRequire(import.meta.url).resolve('diff'),
						options,
					},
				})
				const reply = once(worker, 'message', signal ? { signal } : {})
				worker.postMessage([before, after])
				const [patch] = await reply
				return patch as Patch | undefined
			} catch {
				signal?.throwIfAborted()
				// No thread to be had: compared here, within the same time.
				void worker?.terminate()
				worker = undefined
				return compareHere(before, after, signal)
			}
		},
		close: async () => worker?.terminate(),
	}
}

const SKIPPED: Readonly<Record<string, string>> = {
	'too-large': 'too large to keep',
	'outside-cwd': 'outside the project folder',
	sandbox: 'changed inside the sandbox',
	'snapshot-failed': 'could not be saved',
}

async function turnFile(
	file: LatestTurnFile,
	budget: ByteBudget,
	comparing: Comparer,
): Promise<ChangedFile> {
	const { before, after } = file
	const base = {
		path: printablePath(file.rel),
		tags: before === null ? ['new'] : after === null && !file.pending ? ['deleted'] : [],
		hunks: [],
	}
	if (file.pending)
		return { ...base, tags: [], notice: 'Still being written; its lines are not here yet.' }
	const size = Math.max(before?.size ?? 0, after?.size ?? 0)
	if (before?.stored === false || after?.stored === false || size > DIFF_FILE_BYTES) {
		return {
			...base,
			notice: `Too large to show here (${size.toLocaleString('en-US')} bytes).`,
		}
	}
	const need = (before?.size ?? 0) + (after?.size ?? 0)
	if (need > budget.left) return { ...base, notice: BUDGET_NOTICE }
	try {
		const old = before ? await file.read(before.sha256) : Buffer.alloc(0)
		const now = after ? await file.read(after.sha256) : Buffer.alloc(0)
		if (isBinary(old) || isBinary(now)) return { ...base, tags: [...base.tags, 'binary'] }
		budget.left -= need
		const was = old.toString('utf8')
		const is = now.toString('utf8')
		// Compared without carriage returns, so a change of line endings is named, not drawn.
		const oldText = was.replace(/\r\n/g, '\n')
		const newText = is.replace(/\r\n/g, '\n')
		// A conversion takes ended lines of both kinds: losing the last line break is not one.
		const endings =
			before &&
			after &&
			was.includes('\r\n') !== is.includes('\r\n') &&
			was.includes('\n') &&
			is.includes('\n')
				? [lineEndingsTag(is.includes('\r\n'))]
				: []
		if (before && after && was !== is && oldText === newText) {
			return {
				...base,
				tags: [...base.tags, ...endings],
				notice: 'Only the line endings differ.',
			}
		}
		const patch = await comparing.compare(oldText, newText)
		if (!patch) {
			return { ...base, notice: 'The two versions differ too much to compare line by line.' }
		}
		let added = 0
		let removed = 0
		let leftOut = 0
		let room = DIFF_FILE_BYTES
		const hunks = patch.hunks.flatMap((hunk) => {
			const lines: string[] = []
			for (const line of hunk.lines) {
				if (line.startsWith('+')) added += 1
				else if (line.startsWith('-')) removed += 1
				// `\ No newline at end of file` is kept with the line it is about.
				else if (!line.startsWith(' ') && !line.startsWith('\\')) continue
				if (leftOut > 0 || line.length + 1 > room) {
					leftOut += 1
					continue
				}
				room -= line.length + 1
				lines.push(line)
			}
			return lines.length > 0 ? [renumbered({ ...hunk, lines })] : []
		})
		return {
			...base,
			tags: [...base.tags, ...endings],
			added,
			removed,
			hunks,
			...(leftOut > 0
				? { notice: fileTooLargeNotice(leftOut, 'Open the file to read them.') }
				: {}),
		}
	} catch {
		return { ...base, notice: 'The saved copy of this file could not be read.' }
	}
}

/** The turn of the latest reply still in the conversation, as its log has it. */
export function latestTurnId(records: readonly SessionRecord[]): string | undefined {
	const gone = withdrawnTurns(records)
	let latest: string | undefined
	for (const record of records) {
		if (record.type === 'turn_started' && !gone.has(record.turnId)) latest = record.turnId
	}
	return latest
}

/** The last answer, good for as long as that log is unchanged. */
let found: { readonly of: string; readonly turnId: string | undefined } | undefined

/** {@link latestTurnId} of a conversation's log, keeping none of what was said or run. */
export async function readLatestTurnId(
	file: string,
	sessionId: SessionId,
): Promise<string | undefined> {
	const { size, mtimeMs } = await stat(file)
	const of = `${file} ${size} ${mtimeMs}`
	if (found?.of === of) return found.turnId
	const kept: SessionRecord[] = []
	let read = 0
	for await (const { record } of streamSessionLog(file, { mode: 'tolerant', sessionId })) {
		if (
			record.type === 'turn_started' ||
			record.type === 'turn_failed' ||
			record.type === 'conversation_rewind'
		)
			kept.push(record)
		else if (record.type === 'message')
			kept.push({ ...record, content: { role: record.content.role, content: '' } as Message })
		else if (record.type === 'compaction') kept.push({ ...record, summary: [] })
		read += 1
		// A long log leaves the keyboard its turn.
		if (read % 200 === 0) await new Promise((resolve) => setImmediate(resolve))
	}
	found = { of, turnId: latestTurnId(kept) }
	return found.turnId
}

export async function turnChanges(
	store: FileCheckpointStore | undefined,
	/** The latest reply's turn; without one the latest recorded change is shown. */
	latestReply?: () => Promise<string | undefined>,
	/** Aborts when nobody is waiting for the answer any more. */
	signal?: AbortSignal,
	/** A reason against reading a file, by its path in the project folder; its lines stay out. */
	mayRead?: (path: string) => string | null,
): Promise<ChangeSet> {
	if (!store) {
		return {
			kind: 'unavailable',
			reason:
				'File changes are not being saved in this conversation, so what a reply changed cannot be shown.',
		}
	}
	try {
		const asked = await latestReply?.()
		const turn = await store.latestTurn(asked)
		if (!turn) {
			return {
				kind: 'changes',
				files: [],
				problems: [],
				notes: [],
				empty:
					asked === undefined
						? 'No reply in this conversation has changed a file yet.'
						: 'The latest reply recorded no file changes.',
			}
		}
		const of = turn.label ? `the reply to “${printablePath(turn.label)}”` : 'the latest change'
		const problems: string[] = []
		if (turn.expired) problems.push('The saved file history of that reply has expired.')
		for (const skip of turn.skipped) {
			problems.push(
				`Not shown: ${printablePath(skip.path)} (${SKIPPED[skip.reason] ?? skip.reason}).`,
			)
		}
		if (turn.uncoveredShell) {
			problems.push(
				'Some command or delegated work could not be tracked; its changes are not here.',
			)
		}
		const notes = [`Changes of ${of}.`]
		if (turn.status === 'undone') notes.push('These changes were undone.')
		if (turn.status === 'partially_undone') notes.push('Some of these changes were undone.')
		const budget: ByteBudget = { left: DIFF_TOTAL_BYTES }
		const files: ChangedFile[] = []
		const comparing = comparer(signal)
		try {
			for (const file of turn.files) {
				signal?.throwIfAborted()
				files.push(
					mayRead?.(file.rel)
						? { path: printablePath(file.rel), tags: [], hunks: [], notice: REFUSED_NOTICE }
						: await turnFile(file, budget, comparing),
				)
			}
		} finally {
			await comparing.close()
		}
		return {
			kind: 'changes',
			files,
			problems,
			notes,
			empty: `No file differs after ${of}.`,
		}
	} catch (error) {
		return {
			kind: 'unavailable',
			reason:
				`The saved file history could not be read. ${error instanceof Error ? error.message : ''}`.trim(),
		}
	}
}
