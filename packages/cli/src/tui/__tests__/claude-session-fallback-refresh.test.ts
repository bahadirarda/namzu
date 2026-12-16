/** After a fallback to another owner sign-in, that session is the one kept fresh. */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProviderError, ProviderRegistry, createUserMessage } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { resetAdoptedClaudeSession } from '../../integrations/providers/claude-session-pick.js'
import { PROVIDER_REGISTRY, type Preferences } from '../../integrations/providers/index.js'
import { type AgentSession, createAgentSession } from '../agent.js'

interface Cred {
	accessToken: string
	refreshToken?: string
	expiresAt?: number
}

const A = '/scratch/a/.claude/.credentials.json'
const B = '/scratch/b/.claude/.credentials.json'

const files = vi.hoisted(() => ({ current: new Map<string, Cred>() }))
const replaced = vi.hoisted(() => ({ paths: [] as string[] }))
const queries = vi.hoisted(() => ({ providers: [] as unknown[] }))

vi.mock('../../integrations/providers/harness-credentials.js', async (importOriginal) => {
	const actual =
		await importOriginal<typeof import('../../integrations/providers/harness-credentials.js')>()
	return {
		...actual,
		readClaudeCredentialFile: (path: string) => files.current.get(path) ?? null,
		replaceClaudeCredentialFile: (path: string, expected: Cred, replacement: Cred) => {
			const current = files.current.get(path)
			if (!current || current.accessToken !== expected.accessToken) {
				return { replaced: false, current: current ?? null }
			}
			replaced.paths.push(path)
			files.current.set(path, replacement)
			return { replaced: true, current: replacement }
		},
	}
})

vi.mock('@namzu/sdk', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@namzu/sdk')>()
	return {
		...actual,
		query: (params: { provider: unknown }) => {
			queries.providers.push(params.provider)
			return (async function* () {})()
		},
	}
})

vi.mock('../../integrations/subagents/runtime.js', () => ({
	createSubagentRuntime: async () => {
		throw new Error('subagent intentionally unavailable in this fixture')
	},
}))

const preferences = {
	version: 3,
	providers: [{ id: 'anthropic' }],
	subagents: { active: [] },
} as Preferences

/** Tokens the fake service turns away with a 403. */
const refused = new Set<string>()
/** Tokens each fake client was asked with, in order. */
const asked: string[] = []

interface Fake {
	token: string
	chatStream: (params: unknown) => AsyncGenerator<unknown>
}

const roots: string[] = []
const sessions: AgentSession[] = []

function detected(now: number) {
	const a: Cred = { accessToken: 'a1', refreshToken: 'ra', expiresAt: now + 3_600_000 }
	const b: Cred = { accessToken: 'b1', refreshToken: 'rb', expiresAt: now + 3_000_000 }
	files.current.set(A, a)
	files.current.set(B, b)
	return [
		{
			entry: PROVIDER_REGISTRY['anthropic'],
			source: { kind: 'claude-file', path: A },
			apiKey: a.accessToken,
			oauth: {
				refreshToken: a.refreshToken,
				expiresAt: a.expiresAt,
				origin: 'claude-file' as const,
				sourcePath: A,
			},
			sessionPick: {
				reason: 'newest valid session' as const,
				chosen: A,
				sessions: [
					{ label: A, credential: a },
					{ label: B, credential: b },
				],
			},
			alternatives: [],
		},
	]
}

async function open(now: number): Promise<AgentSession> {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-session-fallback-'))
	roots.push(cwd)
	const agent = await createAgentSession(preferences, detected(now) as never, { cwd })
	sessions.push(agent)
	return agent
}

async function turn(agent: AgentSession): Promise<Fake> {
	await agent
		.send([createUserMessage('hello')])
		[Symbol.asyncIterator]()
		.next()
	return queries.providers.at(-1) as Fake
}

async function drain(provider: Fake): Promise<void> {
	for await (const _ of provider.chatStream({})) {
		// output is irrelevant here
	}
}

beforeEach(() => {
	resetAdoptedClaudeSession()
	files.current.clear()
	replaced.paths.length = 0
	queries.providers.length = 0
	refused.clear()
	asked.length = 0
	vi.spyOn(ProviderRegistry, 'create').mockImplementation(((config: Record<string, unknown>) => {
		const token = String(config.authToken ?? config.apiKey ?? '')
		const provider: Fake = {
			token,
			async *chatStream() {
				asked.push(token)
				if (refused.has(token)) {
					throw new ProviderError({ code: 'auth', status: 403, message: 'refused' })
				}
				yield { type: 'done' }
			},
		}
		return { provider }
	}) as never)
})

afterEach(async () => {
	vi.unstubAllGlobals()
	for (const s of sessions.splice(0)) await s.close()
	for (const root of roots.splice(0)) removeTempDir(root)
	vi.restoreAllMocks()
})

describe('the Claude session in use after a fallback', () => {
	it('is reread and renewed from its own file, never the one first chosen', async () => {
		const now = Date.now()
		const agent = await open(now)
		refused.add('a1')
		await drain(await turn(agent))
		expect(asked).toEqual(['a1', 'b1'])

		// The fallback's token nears expiry and its owner file holds a due grant.
		files.current.set(B, { accessToken: 'b1', refreshToken: 'rb', expiresAt: now + 10_000 })
		const fetchSpy = vi.fn(
			async () =>
				new Response(
					JSON.stringify({ access_token: 'b2', refresh_token: 'rb2', expires_in: 3_600 }),
					{ status: 200 },
				),
		)
		vi.stubGlobal('fetch', fetchSpy)
		const next = await turn(agent)

		expect(next.token).toBe('b2')
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		expect(replaced.paths).toEqual([B])
		expect(files.current.get(A)?.accessToken).toBe('a1')
	})

	it('picks up a rotation the owner made in the fallback file', async () => {
		const now = Date.now()
		const agent = await open(now)
		refused.add('a1')
		await drain(await turn(agent))

		files.current.set(B, {
			accessToken: 'b-rotated',
			refreshToken: 'rb3',
			expiresAt: now + 7_200_000,
		})
		const next = await turn(agent)

		expect(next.token).toBe('b-rotated')
		expect(replaced.paths).toEqual([])
	})

	it('tries the original once more when the fallback is refused after that', async () => {
		const now = Date.now()
		const agent = await open(now)
		refused.add('a1')
		await drain(await turn(agent))

		files.current.set(B, {
			accessToken: 'b-rotated',
			refreshToken: 'rb3',
			expiresAt: now + 7_200_000,
		})
		refused.delete('a1')
		refused.add('b-rotated')
		asked.length = 0
		await drain(await turn(agent))

		expect(asked).toEqual(['b-rotated', 'a1'])
	})
})
