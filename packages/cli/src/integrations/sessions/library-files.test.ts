/**
 * The Library's files, read from real conversation logs: what a receipt names,
 * what a taken-back or undone reply does not leave behind, which conversation a
 * file written twice belongs to, and what a path that is gone or leads
 * somewhere else is called.
 */

import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type SessionId, type TurnId, createUserMessage, generateTurnId } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { recordTurn } from '../../__fixtures__/session-log.js'
import { type Manifest, writeManifest } from '../../checkpoints/manifest.js'
import { LIBRARY_FILES_MAX, libraryFiles } from './library-files.js'
import {
	type CliSessions,
	archiveConversation,
	closeSessions,
	openSessions,
	startConversation,
} from './store.js'

let root: string
let folder: string
let sessions: CliSessions
let calls = 0

beforeEach(async () => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-library-')))
	folder = join(root, 'project')
	mkdirSync(folder)
	sessions = await openSessions(folder, { stateRoot: join(root, 'home') })
	vi.useFakeTimers({ toFake: ['Date'] })
	vi.setSystemTime(new Date('2026-09-01T00:00:00Z'))
})

afterEach(() => {
	vi.useRealTimers()
	closeSessions(sessions)
	rmSync(root, { recursive: true, force: true })
})

const at = (path: string) => join(folder, path)
const put = (path: string, body = 'x') => writeFileSync(at(path), body)

/** A finished call with a receipt. */
const call = (
	facts: Record<string, unknown> | undefined,
	more: Record<string, unknown> = {},
): Record<string, unknown> => ({
	type: 'tool_completed',
	toolUseId: `call-${++calls}`,
	toolName: 'write',
	isError: false,
	result: 'ok',
	outputTruncated: false,
	...(facts ? { facts } : {}),
	...more,
})
const wrote = (path: string, more: Record<string, unknown> = {}) =>
	call({ kind: 'write', operation: 'created', path: at(path) }, more)

async function reply(
	sessionId: SessionId,
	records: Record<string, unknown>[],
	turnId: TurnId = generateTurnId(),
): Promise<TurnId> {
	// Each reply is later than the one before it.
	vi.setSystemTime(Date.now() + 60_000)
	await recordTurn(sessions, sessionId, [createUserMessage('make files')], { records, turnId })
	return turnId
}

async function chat(...records: Record<string, unknown>[]): Promise<SessionId> {
	const id = await startConversation(sessions)
	await reply(id, records)
	return id
}

const names = async () =>
	(await libraryFiles(sessions, folder)).map((file) => file.path.slice(folder.length + 1)).sort()

const history = (sessionId: SessionId) => sessions.paths.fileHistory({ sessionId })

const manifest = (turnId: TurnId, over: Partial<Manifest>): Manifest => ({
	version: 1,
	turnId,
	seq: 1,
	label: 'make files',
	startedAt: 1,
	lastEditAt: 1,
	status: 'applied',
	entries: [],
	skipped: [],
	uncoveredShell: false,
	...over,
})

const blob = (letter: string) => ({ sha256: letter.repeat(64), size: 1, mode: 0o644 })

const edit = (path: string, before: string, after: string): Manifest['entries'][number] => ({
	path: at(path),
	rel: path,
	root: 'cwd',
	before: blob(before),
	after: blob(after),
	tool: 'edit',
	toolUseId: `edit-${++calls}`,
	state: 'done',
})

describe('the files a folder’s conversations produced', () => {
	it('takes the path a receipt names, whole or from the diff it showed, and nothing else', async () => {
		for (const path of ['whole.txt', 'relative.txt', 'cut.txt', 'same.txt', 'failed.txt']) put(path)
		put('read.txt')
		await chat(
			wrote('whole.txt'),
			call(
				{ kind: 'edit', path: 'shortened…' },
				{ presentation: { kind: 'diff', path: 'relative.txt' } },
			),
			// A result that was cut short keeps the whole diff apart from the shortened one.
			call(
				{ kind: 'write', path: '…' },
				{
					outputTruncated: true,
					presentation: { kind: 'diff', path: 'wrong.txt' },
					savedPresentation: { kind: 'diff', path: 'cut.txt' },
				},
			),
			call({ kind: 'write', operation: 'unchanged', path: at('same.txt') }),
			wrote('failed.txt', { isError: true }),
			call({ kind: 'read', path: at('read.txt') }),
		)
		expect(await names()).toEqual(['cut.txt', 'relative.txt', 'whole.txt'])
	})

	it('gives a file two conversations wrote to the one that wrote it last', async () => {
		put('report.md')
		const first = await chat(wrote('report.md'))
		const second = await chat(wrote('report.md'))
		await archiveConversation(sessions, second)
		let files = await libraryFiles(sessions, folder)
		expect(files).toHaveLength(1)
		expect(files[0]).toMatchObject({ sessionId: second, archived: true, size: 1 })
		await reply(first, [wrote('report.md')])
		files = await libraryFiles(sessions, folder)
		expect(files[0]).toMatchObject({ sessionId: first, archived: false })
	})

	it('says a file is gone, or that a handed-over link leads elsewhere now', async () => {
		put('gone.txt')
		put('real.txt')
		put('other.txt')
		symlinkSync(at('real.txt'), at('link.txt'))
		await chat(
			wrote('gone.txt'),
			call({ kind: 'shared', files: [{ path: at('link.txt'), real: at('real.txt') }] }),
		)
		expect((await libraryFiles(sessions, folder)).filter((f) => f.missing)).toEqual([])
		unlinkSync(at('gone.txt'))
		unlinkSync(at('link.txt'))
		symlinkSync(at('other.txt'), at('link.txt'))
		const files = await libraryFiles(sessions, folder)
		expect(
			files
				.filter((f) => f.missing)
				.map((f) => f.path)
				.sort(),
		).toEqual([at('gone.txt'), at('link.txt')])
	})

	it('drops what an undo took back, also when the log itself did not change', async () => {
		put('kept.txt')
		put('back.txt')
		put('gone-whole.txt')
		put('shared.txt')
		const id = await startConversation(sessions)
		const partly = await reply(id, [
			wrote('kept.txt'),
			wrote('back.txt'),
			call({ kind: 'shared', files: [{ path: at('shared.txt') }] }),
		])
		const whole = await reply(id, [wrote('gone-whole.txt')])
		expect(await names()).toEqual(['back.txt', 'gone-whole.txt', 'kept.txt', 'shared.txt'])

		await writeManifest(
			history(id),
			manifest(partly, {
				status: 'partially_undone',
				undone: { at: 2, by: 'you', files: [at('back.txt'), at('shared.txt')] },
			}),
		)
		await writeManifest(history(id), manifest(whole, { seq: 2, status: 'undone' }))
		// A file handed over was still handed over.
		expect(await names()).toEqual(['kept.txt', 'shared.txt'])
	})

	it('leaves out a file whose edits in one reply came to nothing', async () => {
		put('there-and-back.txt')
		put('changed.txt')
		const id = await startConversation(sessions)
		const turn = await reply(id, [wrote('there-and-back.txt'), wrote('changed.txt')])
		await writeManifest(
			history(id),
			manifest(turn, {
				entries: [
					edit('there-and-back.txt', 'a', 'b'),
					edit('changed.txt', 'a', 'b'),
					edit('there-and-back.txt', 'b', 'a'),
				],
			}),
		)
		expect(await names()).toEqual(['changed.txt'])
	})

	it('answers no more than its limit, the newest', async () => {
		const id = await startConversation(sessions)
		const many = Array.from({ length: LIBRARY_FILES_MAX }, (_, i) => ({ path: at(`old-${i}`) }))
		await reply(id, [call({ kind: 'shared', files: many })])
		await reply(id, [wrote('newest.txt')])
		const files = await libraryFiles(sessions, folder)
		expect(files).toHaveLength(LIBRARY_FILES_MAX)
		expect(files[0]?.path).toBe(at('newest.txt'))
	})
})
