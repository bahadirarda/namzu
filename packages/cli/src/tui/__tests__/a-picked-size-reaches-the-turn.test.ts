/**
 * A size picked for a model reaches the turn's compaction config, and a pick
 * made while the conversation is open holds from the next reply.
 *
 * This drives the real session's `send` and reads what the turn was started
 * with.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { AutoCompactByModel } from '../../integrations/compaction/auto-compact-choice.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
// Imported at the top so that loading the module graph is not billed to a test.
import { type AgentSession, createAgentSession } from '../agent.js'

const queryCalls: Record<string, unknown>[] = []
vi.mock('@namzu/sdk', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@namzu/sdk')>()
	return {
		...actual,
		query: (params: Record<string, unknown>) => {
			queryCalls.push(params)
			return (async function* () {})()
		},
	}
})

const preferences = {
	version: 3,
	providers: [{ id: 'anthropic', model: 'claude-sonnet-4-5' }],
	subagents: { active: [] },
} as Preferences

const detected = [
	{
		entry: {
			id: 'anthropic',
			label: 'Anthropic',
			defaultModel: 'claude-sonnet-4-5',
			requiresApiKey: true,
			envVars: ['ANTHROPIC_API_KEY'],
		},
		source: 'env',
		apiKey: 'sk-ant-not-a-real-key',
		alternatives: [],
	} as unknown as DetectedProvider,
]

const KEY = 'anthropic/claude-sonnet-4-5'

let cwd: string

beforeEach(() => {
	queryCalls.length = 0
	cwd = mkdtempSync(join(tmpdir(), 'namzu-picked-size-'))
	vi.stubEnv('NAMZU_AUTO_COMPACT_WINDOW', undefined)
})

afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(cwd)
})

async function send(
	session: AgentSession,
	options?: Parameters<AgentSession['send']>[1],
): Promise<Record<string, unknown> | undefined> {
	for await (const _event of session.send(
		[{ role: 'user', content: 'carry on', timestamp: 0 }],
		options,
	)) {
		// drain the real AgentSession boundary
	}
	return queryCalls.at(-1)?.compactionConfig as Record<string, unknown> | undefined
}

describe('a size picked for the model', () => {
	it('is read again at every reply', async () => {
		let picks: AutoCompactByModel = {}
		const session = await createAgentSession(preferences, detected, {
			cwd,
			readAutoCompactByModel: () => picks,
		})
		try {
			expect(await send(session)).not.toHaveProperty('autoCompactWindowTokens')
			expect(session.autoCompactReading?.().modelKey).toBe(KEY)
			picks = { [KEY]: 400_000 }
			expect((await send(session))?.autoCompactWindowTokens).toBe(400_000)
			expect(session.autoCompactSize?.()).toBe(400_000)
			picks = { [KEY]: 'auto' }
			expect(await send(session)).not.toHaveProperty('autoCompactWindowTokens')
		} finally {
			await session.close()
		}
	})

	it('gives a model the reply moves to its own size, from the picks the reply started with', async () => {
		let picks: AutoCompactByModel = { [KEY]: 400_000, 'anthropic/claude-opus-4-1': 300_000 }
		const session = await createAgentSession(preferences, detected, {
			cwd,
			readAutoCompactByModel: () => picks,
		})
		try {
			await send(session)
			const forModel = queryCalls.at(-1)?.compactionConfigForModel as (
				model: string,
			) => Record<string, unknown>
			picks = {}
			expect(forModel('claude-opus-4-1').autoCompactWindowTokens).toBe(300_000)
			expect(forModel('claude-haiku-4-5')).not.toHaveProperty('autoCompactWindowTokens')
			expect(forModel('claude-sonnet-4-5').autoCompactWindowTokens).toBe(400_000)
		} finally {
			await session.close()
		}
	})

	it('gives a fallback member the size of the model that runs, under the id it is configured by', async () => {
		const session = await createAgentSession(
			{
				...preferences,
				providers: [
					{ id: 'anthropic', model: 'claude-sonnet-4-5' },
					{ id: 'anthropic', model: 'claude-opus-4-1' },
				],
			} as Preferences,
			detected,
			{
				cwd,
				autoCompactByModel: { [KEY]: 400_000, 'anthropic/claude-opus-4-1': 300_000 },
			},
		)
		try {
			await send(session)
			const forModel = queryCalls.at(-1)?.compactionConfigForModel as (
				model: string,
				member?: { index: number; providerId: string },
			) => Record<string, unknown>
			// A driver can carry another id than the provider it was configured as.
			const config = forModel('claude-opus-4-1', { index: 1, providerId: 'http' })
			expect(config.autoCompactWindowTokens).toBe(300_000)
			expect(config.settingsKey).toBe('anthropic/claude-opus-4-1')
		} finally {
			await session.close()
		}
	})

	it('holds off the trimming for a lapsed prompt cache, which would come before the size', async () => {
		let picks: AutoCompactByModel = {}
		const session = await createAgentSession(preferences, detected, {
			cwd,
			readAutoCompactByModel: () => picks,
		})
		const lapsed = { clearStaleToolResults: { minSavedTokens: 1, keepRecentToolResults: 0 } }
		try {
			expect((await send(session, lapsed))?.clearStaleToolResultsAtStart).toEqual({
				minSavedTokens: 1,
				keepRecentToolResults: 0,
			})
			picks = { [KEY]: 400_000 }
			expect(await send(session, lapsed)).not.toHaveProperty('clearStaleToolResultsAtStart')
			picks = { [KEY]: 'auto' }
			expect(await send(session, lapsed)).toHaveProperty('clearStaleToolResultsAtStart')
		} finally {
			await session.close()
		}
	})

	it('stays what the session started with when the file cannot be read', async () => {
		const session = await createAgentSession(preferences, detected, {
			cwd,
			autoCompactByModel: { [KEY]: 300_000 },
			readAutoCompactByModel: () => {
				throw new Error('not readable')
			},
		})
		try {
			expect((await send(session))?.autoCompactWindowTokens).toBe(300_000)
		} finally {
			await session.close()
		}
	})
})
