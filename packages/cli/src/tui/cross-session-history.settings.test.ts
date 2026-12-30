import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { access, readFile, readdir, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { recordTurn } from '../__fixtures__/session-log.js'
import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { CLEANUP_STATE_FILE } from '../integrations/sessions/cleanup.js'
import { PROMPT_HISTORY_FILE } from '../integrations/sessions/prompt-history.js'
import { closeSessions, openSessions, startConversation } from '../integrations/sessions/store.js'
import { trustDir } from '../integrations/trust/store.js'
import {
	cleanupOnStart,
	keepsPromptHistory,
	loadEarlierPrompts,
	recordSentPrompt,
} from './cross-session-history.js'

// The write of a sent prompt is not awaited by the box; keep each one so a test can await it.
const writes = vi.hoisted(() => [] as Promise<unknown>[])
vi.mock('../integrations/sessions/prompt-history.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../integrations/sessions/prompt-history.js')>()
	return {
		...actual,
		appendPromptHistory: (...args: Parameters<typeof actual.appendPromptHistory>) => {
			const write = actual.appendPromptHistory(...args)
			writes.push(write)
			return write
		},
	}
})

/**
 * A start with `NAMZU_HOME` unset: the home is `~/.namzu` and its `config.yaml` is the person's
 * settings. Every other suite here runs with `NAMZU_HOME` set, which the settings readers take
 * over the `home` they are handed.
 */

const DAY_MS = 24 * 60 * 60 * 1000
const dirs: string[] = []

afterEach(() => {
	vi.unstubAllEnvs()
	writes.splice(0)
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

async function start(settings: string | undefined) {
	const userHome = mkdtempSync(join(tmpdir(), 'namzu-settings-home-'))
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-settings-cwd-'))
	dirs.push(userHome, cwd)
	const namzuHome = join(userHome, '.namzu')
	mkdirSync(namzuHome)
	if (settings !== undefined) writeFileSync(join(namzuHome, 'config.yaml'), settings)
	vi.stubEnv('HOME', userHome)
	vi.stubEnv('USERPROFILE', userHome)
	vi.stubEnv('NAMZU_HOME', undefined)
	trustDir(cwd)
	const sessions = await openSessions(cwd)
	expect(sessions.root).toBe(namzuHome)
	return { sessions, namzuHome }
}

async function age(path: string, at: Date): Promise<void> {
	for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
		await age(join(path, entry.name), at)
	}
	await utimes(path, at, at)
}

/** A start past the first notice's week, beside a conversation last used 40 days ago. */
async function sweepBesideAnOldConversation(settings: string | undefined) {
	const { sessions, namzuHome } = await start(settings)
	try {
		const old = await startConversation(sessions)
		await recordTurn(sessions, old, [
			{ role: 'user', content: 'an old question' },
			{ role: 'assistant', content: 'ok' },
		] as never)
		const log = sessions.paths.sessionLog({ sessionId: old })
		const then = new Date(Date.now() - 40 * DAY_MS)
		await age(sessions.paths.sessionDir({ sessionId: old }), then)
		await utimes(log, then, then)
		writeFileSync(
			join(namzuHome, CLEANUP_STATE_FILE),
			`${JSON.stringify({ noticeShownAt: new Date(Date.now() - 8 * DAY_MS).toISOString() })}\n`,
		)
		const now = await startConversation(sessions)
		await cleanupOnStart({ sessions, sessionId: now, startedAt: Date.now() }, () => true)
		return await access(log).then(
			() => 'kept',
			() => 'removed',
		)
	} finally {
		closeSessions(sessions)
	}
}

describe('the settings of a start with NAMZU_HOME unset', () => {
	it('removes a 40-day-old conversation when nothing is set', async () => {
		expect(await sweepBesideAnOldConversation(undefined)).toBe('removed')
	})

	it('keeps it when cleanupPeriodDays says so', async () => {
		expect(await sweepBesideAnOldConversation('cleanupPeriodDays: 3650\n')).toBe('kept')
	})

	it('removes nothing when the settings cannot be read', async () => {
		expect(await sweepBesideAnOldConversation('cleanupPeriodDays: 0\n')).toBe('kept')
	})

	it('writes no prompt and reads none with promptHistory: false', async () => {
		const { sessions, namzuHome } = await start('promptHistory: false\n')
		try {
			const id = await startConversation(sessions)
			recordSentPrompt(sessions, id, 'not to be written', undefined)
			await Promise.all(writes)
			await expect(readFile(join(namzuHome, PROMPT_HISTORY_FILE), 'utf8')).rejects.toThrow('ENOENT')
			expect(keepsPromptHistory(sessions)).toBe(false)
			expect(await loadEarlierPrompts({ sessions, sessionId: id, startedAt: Date.now() })).toEqual(
				[],
			)
		} finally {
			closeSessions(sessions)
		}
	})

	it('writes the prompt when nothing is set', async () => {
		const { sessions, namzuHome } = await start(undefined)
		try {
			const id = await startConversation(sessions)
			recordSentPrompt(sessions, id, 'to be written', undefined)
			await Promise.all(writes)
			expect(await readFile(join(namzuHome, PROMPT_HISTORY_FILE), 'utf8')).toContain(
				'to be written',
			)
		} finally {
			closeSessions(sessions)
		}
	})
})
