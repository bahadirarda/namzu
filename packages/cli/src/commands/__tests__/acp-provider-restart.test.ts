import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/registry.js'
import type { ModelListing } from '../../tui/agent.js'
import { createCliAcpRuntime } from '../acp.js'

const context = {
	config: {},
	formatter: { name: 'text' as const, print: () => {}, info: () => {}, error: () => {} },
}
const NOT_SET_UP = 'This provider is not configured. Set it up in Namzu first.'

const signedIn: DetectedProvider = {
	entry: PROVIDER_REGISTRY['anthropic'],
	apiKey: 'SYNTHETIC_SECRET_MUST_NOT_REACH_UI',
	source: { kind: 'env', envName: 'SYNTHETIC_KEY' },
	alternatives: [],
}
const saved: Preferences = {
	version: 3,
	providers: [{ id: 'anthropic', model: 'claude-haiku-5-5' }],
	subagents: { active: [] },
}

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-acp-restart-'))
	vi.stubEnv('NAMZU_HOME', home)
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(home)
})

/** A discovery that answers from `answers` in turn, and keeps giving the last one. */
function runtimeAnswering(answers: readonly (readonly DetectedProvider[])[]) {
	let call = 0
	const probe = vi.fn(async () => {
		const detected = answers[Math.min(call, answers.length - 1)] ?? []
		call += 1
		return { preferences: saved, detected, needsRepickReason: null, credentialGap: null }
	})
	const describeModels = vi.fn(
		async (): Promise<ModelListing> => ({
			kind: 'ok',
			models: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }],
		}),
	)
	const createSession = vi.fn(async () => ({
		hasProvider: true,
		errorHint: null,
		mcpFailed: [],
		close: async () => {},
		jobs: () => [],
		send: async function* () {
			yield { kind: 'done', stopReason: 'end_turn' } as const
		},
	}))
	const runtime = createCliAcpRuntime(context, {
		probe,
		probeRetryDelaysMs: [0, 0],
		describeModels,
		createSession,
		decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
		resolveProjectContext: (ctx: unknown) => ctx,
		resolveSession: async () => ({ sessionId: asSessionId(fixtureUuid('provider-restart')) }),
	} as never)
	return { runtime, probe, createSession }
}

it('asks again when the first discovery missed a sign-in, and the model list loads', async () => {
	const { runtime, probe } = runtimeAnswering([[], [signedIn]])
	const view = await runtime.models('anthropic')
	expect(view.models.map((row) => row.id)).toEqual(['claude-haiku-5-5'])
	expect(probe).toHaveBeenCalledTimes(2)
	// The recovered answer is kept: nothing else is read for the next calls.
	expect(await runtime.providerStatus()).toMatchObject({
		selected: { id: 'anthropic', model: 'claude-haiku-5-5' },
	})
	expect(probe).toHaveBeenCalledTimes(2)
})

it('asks again for the model settings and for a selection too', async () => {
	const settings = runtimeAnswering([[], [signedIn]])
	await expect(
		settings.runtime.modelSettings('anthropic', 'claude-haiku-5-5'),
	).resolves.toBeDefined()
	expect(settings.probe).toHaveBeenCalledTimes(2)

	const selection = runtimeAnswering([[], [], [signedIn]])
	const sessionId = asSessionId(fixtureUuid('provider-restart'))
	await selection.runtime.selectProvider(sessionId, 'anthropic', 'claude-haiku-5-5')
	expect(selection.probe).toHaveBeenCalledTimes(3)
})

it('opens a conversation on the saved model when the first discovery missed it', async () => {
	const { runtime, createSession } = runtimeAnswering([[], [signedIn]])
	await runtime.gateway.prompt({
		sessionId: asSessionId(fixtureUuid('provider-restart')),
		cwd: '/project',
		prompt: 'hello',
		history: [],
		filesystem: undefined,
		signal: new AbortController().signal,
		onEvent: () => {},
		ask: async () => ({ kind: 'reject' }),
	} as never)
	expect(createSession).toHaveBeenCalled()
	const call = createSession.mock.calls[0] as unknown as [Preferences, DetectedProvider[]]
	expect(call[0].providers[0]).toEqual({ id: 'anthropic', model: 'claude-haiku-5-5' })
	expect(call[1].map(({ entry }) => entry.id)).toEqual(['anthropic'])
})

it('says "not set up" when there is no sign-in at all, and does not re-read on every call', async () => {
	const { runtime, probe } = runtimeAnswering([[]])
	await expect(runtime.models('anthropic')).rejects.toThrow(NOT_SET_UP)
	expect(probe).toHaveBeenCalledTimes(3)
	await expect(runtime.models('anthropic')).rejects.toThrow(NOT_SET_UP)
	expect(probe).toHaveBeenCalledTimes(3)
})

it('says the sign-in could not be read when a stored one is there but unreadable', async () => {
	writeFileSync(join(home, 'credentials.json'), '{"subscription": {"accessTok')
	const { runtime } = runtimeAnswering([[]])
	const failure = await runtime.models('anthropic').catch((error: Error) => error)
	expect(failure).toBeInstanceOf(Error)
	expect((failure as Error).message).toBe(
		'Your Claude sign-in could not be read right now. Try again, or sign in again.',
	)
	expect((failure as Error).message).not.toMatch(/not configured|not set up/i)
})

it('looks once more, and never says "not set up", when a stored sign-in reads fine but discovery missed it', async () => {
	writeFileSync(
		join(home, 'credentials.json'),
		JSON.stringify({
			version: 1,
			subscription: {
				accessToken: 'fixture-access',
				refreshToken: 'fixture-refresh',
				expiresAt: Date.now() + 3_600_000,
				scopes: ['user:inference'],
			},
		}),
		{ mode: 0o600 },
	)
	const late = runtimeAnswering([[], [], [], [signedIn]])
	await expect(late.runtime.models('anthropic')).resolves.toBeDefined()
	expect(late.probe).toHaveBeenCalledTimes(4)

	const never = runtimeAnswering([[]])
	const failure = await never.runtime.models('anthropic').catch((error: Error) => error)
	expect((failure as Error).message).not.toMatch(/not configured|not set up/i)
})
