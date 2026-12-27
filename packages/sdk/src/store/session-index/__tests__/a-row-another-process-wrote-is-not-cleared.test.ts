import { appendFileSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '../../../types/ids/index.js'
import type { IndexableRecord } from '../index.js'
import { type IndexSink, discoverSessionLogs, readIndexableRecords } from '../rebuild.js'
import { SqliteSessionIndex, sqliteAvailable } from '../sqlite.js'
import { SLUG, homeWithFixtures, syntheticLog } from './support.js'

/**
 * Two processes share one index file. Each test holds one of them at a step and
 * lets the other write, so the order is the same on every machine.
 */

/** The steps of an index a test holds it at. */
interface Steps {
	refreshNow(...args: unknown[]): Promise<unknown>
	indexSessionNow(...args: unknown[]): Promise<unknown>
	transaction<T>(work: (sink: IndexSink) => T): T
}

const steps = (index: SqliteSessionIndex) => index as unknown as Steps

let root: string
let home: string
let path: string
let first: SqliteSessionIndex
let second: SqliteSessionIndex

beforeEach(async () => {
	if (!sqliteAvailable()) return
	root = mkdtempSync(join(tmpdir(), 'namzu-session-index-'))
	home = join(root, 'home')
	path = join(home, 'index.sqlite')
	homeWithFixtures(home)
	first = await SqliteSessionIndex.open({ home, path })
	second = await SqliteSessionIndex.open({ home, path })
})

afterEach(() => {
	vi.restoreAllMocks()
	if (!sqliteAvailable()) return
	first.close()
	second.close()
	rmSync(root, { recursive: true, force: true })
})

function logOf(sessionId: SessionId) {
	return { slug: SLUG, sessionId, logPath: join(home, 'projects', SLUG, `${sessionId}.jsonl`) }
}

/** A log of `turns` turns, and the same log cut after its first `keep` records. */
function growingLog(label: string, turns: number, keep: number) {
	const { sessionId, text } = syntheticLog(label, turns)
	const lines = text.split(/(?<=\n)/)
	return {
		log: logOf(sessionId),
		lines: lines.length,
		head: lines.slice(0, keep).join(''),
		rest: lines.slice(keep).join(''),
		text,
	}
}

/** What another process's clear of a session does to the shared file. */
function clearFromElsewhere(sessionId: SessionId): void {
	steps(second).transaction((sink) => sink.clearSession(sessionId))
}

describe.skipIf(!sqliteAvailable())('a row another process wrote', () => {
	it('is not cleared by a sync that listed the logs before its log existed', async () => {
		const { log, text } = growingLog('created-after-the-list', 1, 1)
		const refresh = steps(second).refreshNow.bind(second)
		// The first log the sync refreshes: its list of logs is already made.
		vi.spyOn(steps(second), 'refreshNow').mockImplementationOnce(async (...args) => {
			writeFileSync(log.logPath, text)
			await first.refresh(log)
			return refresh(...args)
		})

		await second.sync(home)

		expect((await second.getSession(log.sessionId))?.headSeq).toBeGreaterThan(1)
		expect((await second.listTurns(log.sessionId)).length).toBe(1)
	})

	it('is read again from the start when it is taken away between the head and the write', async () => {
		const { log, lines, head, rest } = growingLog('taken-while-reading', 2, 6)
		writeFileSync(log.logPath, head)
		await first.refresh(log)
		appendFileSync(log.logPath, rest)
		const write = steps(first).indexSessionNow.bind(first)
		// The indexed head has been read; nothing has been written yet.
		vi.spyOn(steps(first), 'indexSessionNow').mockImplementationOnce(async (...args) => {
			clearFromElsewhere(log.sessionId)
			return write(...args)
		})

		await expect(first.refresh(log)).resolves.toBe('grown')

		expect((await first.getSession(log.sessionId))?.headSeq).toBe(lines)
		expect((await first.listTurns(log.sessionId)).length).toBe(2)
	})

	it('is read again from the start when it is taken away between two batches', async () => {
		const { log, lines, text } = growingLog('taken-between-batches', 80, 1)
		writeFileSync(log.logPath, text)
		const transaction = steps(first).transaction.bind(first)
		vi.spyOn(steps(first), 'transaction').mockImplementationOnce((work) => {
			const written = transaction(work)
			clearFromElsewhere(log.sessionId)
			return written
		})

		await first.refresh(log)

		expect((await first.getSession(log.sessionId))?.headSeq).toBe(lines)
		expect((await first.listTurns(log.sessionId)).length).toBe(80)
	})

	it('is not cleared by a read that saw its log before the first record was whole', async () => {
		const { log, text } = growingLog('half-written', 1, 1)
		writeFileSync(log.logPath, text.slice(0, 20))
		const write = steps(second).indexSessionNow.bind(second)
		vi.spyOn(steps(second), 'indexSessionNow').mockImplementationOnce(async (...args) => {
			const read = await write(...args)
			writeFileSync(log.logPath, text)
			await first.refresh(log)
			return read
		})

		await second.refresh(log)

		expect(await second.getSession(log.sessionId)).toBeDefined()
	})

	it('still refuses records handed in that do not continue the indexed head', async () => {
		const { log, text } = growingLog('gap', 2, 1)
		writeFileSync(log.logPath, text)
		const records: IndexableRecord[] = []
		for await (const item of readIndexableRecords(log.logPath)) records.push(item)
		const tail = (async function* () {
			yield* records.slice(6)
		})()

		await expect(
			first.indexSession({ slug: log.slug, logPath: log.logPath, records: tail }),
		).rejects.toThrow('does not continue the indexed head (seq 0)')
	})

	it('goes with a child log that no sync finds once its parent log is gone', async () => {
		const child = (await discoverSessionLogs(home)).find((log) => log.logPath.includes('subagents'))
		if (child === undefined) throw new Error('the fixtures have no child log')
		expect(await first.getSession(child.sessionId)).toBeDefined()
		unlinkSync(`${join(child.logPath, '..', '..')}.jsonl`)

		await first.sync(home)

		expect(await first.getSession(child.sessionId)).toBeUndefined()
	})

	it('is not left behind by a read from the start of a log deleted under it', async () => {
		const { log, text } = growingLog('deleted-while-read', 1, 1)
		writeFileSync(log.logPath, text)
		const transaction = steps(first).transaction.bind(first)
		// The log has been opened and read; its rows are about to be written.
		vi.spyOn(steps(first), 'transaction').mockImplementationOnce((work) => {
			unlinkSync(log.logPath)
			clearFromElsewhere(log.sessionId)
			return transaction(work)
		})

		await expect(first.refresh(log)).resolves.toBe('missing')

		expect(await first.getSession(log.sessionId)).toBeUndefined()
	})

	it('does not end a sync when a log is deleted before it is read', async () => {
		const gone = growingLog('deleted-before-the-sync', 1, 1)
		writeFileSync(gone.log.logPath, gone.text)
		await first.refresh(gone.log)
		unlinkSync(gone.log.logPath)
		const { log, text } = growingLog('deleted-before-its-read', 1, 1)
		writeFileSync(log.logPath, text)
		const write = steps(second).indexSessionNow.bind(second)
		// The only log the sync has to read, after it was seen to be there.
		vi.spyOn(steps(second), 'indexSessionNow').mockImplementationOnce((...args) => {
			unlinkSync(log.logPath)
			return write(...args)
		})

		await second.sync(home)

		expect(await second.getSession(log.sessionId)).toBeUndefined()
		expect(await second.getSession(gone.log.sessionId)).toBeUndefined()
	})

	it('catches up when a shorter write made this one stand down', async () => {
		const { log, lines, text } = growingLog('stood-down', 2, 1)
		const parts = text.split(/(?<=\n)/)
		writeFileSync(log.logPath, parts.slice(0, 3).join(''))
		await first.refresh(log)
		appendFileSync(log.logPath, parts.slice(3, -1).join(''))
		const write = steps(first).indexSessionNow.bind(first)
		// The other process reads all there is, then one more record arrives.
		vi.spyOn(steps(first), 'indexSessionNow').mockImplementationOnce(async (...args) => {
			await second.refresh(log)
			appendFileSync(log.logPath, parts.slice(-1).join(''))
			return write(...args)
		})

		await first.refresh(log)

		expect((await first.getSession(log.sessionId))?.headSeq).toBe(lines)
	})

	it('catches up when a slower read from the start wrote over a longer index', async () => {
		const { log, lines, head, rest } = growingLog('slower-read', 2, 8)
		writeFileSync(log.logPath, head)
		const write = steps(second).indexSessionNow.bind(second)
		vi.spyOn(steps(second), 'indexSessionNow').mockImplementationOnce(async (...args) => {
			const [input, ...others] = args as [{ records: AsyncIterable<IndexableRecord> }]
			// The whole of the shorter log is read; the rest is indexed before it is written.
			const records = (async function* () {
				yield* input.records
				appendFileSync(log.logPath, rest)
				await first.refresh(log)
			})()
			return write({ ...input, records }, ...others)
		})

		await second.refresh(log)

		expect((await second.getSession(log.sessionId))?.headSeq).toBe(lines)
		expect((await second.listTurns(log.sessionId)).length).toBe(2)
	})
})
