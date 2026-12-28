/**
 * Whether a conversation belongs here is asked by nearly every request that names one. It is
 * answered from the log's first record, so it costs the same however long the conversation is, and
 * it refuses what the whole read refuses.
 */

import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
	DiskLogMedium,
	type SessionId,
	asTenantId,
	createUserMessage,
	generateSessionId,
} from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { recordTurn } from '../../../__fixtures__/session-log.js'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import {
	type CliSessions,
	closeSessions,
	conversationLogPath,
	openSessions,
	startConversation,
} from '../store.js'

let cwd: string
let stateRoot: string
let sessions: CliSessions

beforeEach(async () => {
	cwd = mkdtempSync(join(tmpdir(), 'namzu-owns-'))
	stateRoot = mkdtempSync(join(tmpdir(), 'namzu-owns-home-'))
	sessions = await openSessions(cwd, { stateRoot })
})

afterEach(() => {
	vi.restoreAllMocks()
	closeSessions(sessions)
	removeTempDir(cwd)
	removeTempDir(stateRoot)
})

const owns = (id: string) => sessions.store.ownsSession(id as SessionId, sessions.tenantId)
const found = async (id: string) =>
	(await sessions.store.getSession(id as SessionId, sessions.tenantId)) !== null

function write(id: SessionId, text: string): void {
	const file = conversationLogPath(sessions, id)
	mkdirSync(dirname(file), { recursive: true })
	writeFileSync(file, text)
}

it('refuses a wrong id, a missing log, a log with another beginning and another tenant', async () => {
	const id = await startConversation(sessions)
	await recordTurn(sessions, id, [createUserMessage('kept')])
	expect(await owns(id)).toBe(true)

	// The wrong id.
	expect(await owns('../elsewhere')).toBe(false)
	// No log.
	const missing = generateSessionId()
	expect(await owns(missing)).toBe(false)
	expect(await found(missing)).toBe(false)
	// A log that does not open with `session_started`: another record first, half a first line,
	// another conversation's beginning, and nothing at all.
	const [first, ...rest] = readFileSync(conversationLogPath(sessions, id), 'utf8').split('\n')
	const headless = generateSessionId()
	const half = generateSessionId()
	const borrowed = generateSessionId()
	const empty = generateSessionId()
	write(headless, rest.join('\n').replaceAll(id, headless))
	write(half, (first ?? '').replaceAll(id, half))
	write(borrowed, `${first}\n`)
	write(empty, '')
	for (const other of [headless, half, borrowed, empty]) {
		expect(await owns(other)).toBe(false)
		expect(await found(other)).toBe(false)
	}
	// Another tenant.
	expect(
		await sessions.store.ownsSession(id, asTenantId('7a1f0c52-9d3e-4f7b-8a2c-1b6e5d4c3a21')),
	).toBe(false)
})

it('answers from the beginning of a log that grows between two questions', async () => {
	const id = await startConversation(sessions)
	const walked = vi.spyOn(DiskLogMedium.prototype, 'stream')
	const scanned = vi.spyOn(DiskLogMedium.prototype, 'scan')
	expect(await owns(id)).toBe(true)
	expect(walked).not.toHaveBeenCalled()

	// Another writer goes on with the conversation, and leaves a line it never finished.
	await recordTurn(sessions, id, [createUserMessage('written by another process')])
	appendFileSync(conversationLogPath(sessions, id), '{"half a rec')
	walked.mockClear()
	scanned.mockClear()

	expect(await owns(id)).toBe(true)
	expect(walked).not.toHaveBeenCalled()
	expect(scanned).not.toHaveBeenCalled()
})
