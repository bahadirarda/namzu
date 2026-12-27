/**
 * A conversation on a named account, for a provider with no usual sign-in: the app's menus list it
 * and ask it with the account, and the conversation stays on it.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { openCliAccounts } from '../../integrations/accounts/open.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/registry.js'
import type { ModelListing } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

let home: string

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-account-menus-'))
	vi.stubEnv('NAMZU_HOME', home)
})

afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(home)
})

const context = {
	config: {},
	formatter: { name: 'text' as const, print: () => {}, info: () => {}, error: () => {} },
}

const usualSignIn: DetectedProvider = {
	entry: PROVIDER_REGISTRY['openai'],
	source: { kind: 'env', envName: 'SYNTHETIC_KEY' },
	apiKey: 'usual-openai-key',
	alternatives: [],
}

function runtimeFor() {
	const account = openCliAccounts().registry.add({
		provider: 'anthropic',
		label: 'work',
		kind: 'api-key',
		apiKey: 'work-key',
	}).id
	const preferences: Preferences = {
		version: 3,
		providers: [{ id: 'anthropic', model: 'claude-sonnet-4-5', account }],
		subagents: { active: [] },
	}
	const listed: DetectedProvider[] = []
	const createSession = vi.fn(async (_preferences: Preferences) => ({
		hasProvider: true,
		errorHint: null,
		mcpFailed: [],
		close: async () => {},
		send: async function* () {
			yield { kind: 'done', stopReason: 'end_turn' } as const
		},
	}))
	const runtime = createCliAcpRuntime(context, {
		probe: async () => ({
			preferences,
			detected: [usualSignIn],
			needsRepickReason: null,
			credentialGap: null,
		}),
		probeRetryDelaysMs: [],
		describeModels: async (_id: unknown, detected: DetectedProvider): Promise<ModelListing> => {
			listed.push(detected)
			return { kind: 'ok', models: [{ id: 'claude-sonnet-4-5', name: 'Sonnet' }] }
		},
		createSession,
		decideTrust: () => ({ allowed: true, cwd: '/project' }),
		resolveProjectContext: (ctx: unknown) => ctx,
		resolveSession: async () => ({ sessionId: asSessionId(fixtureUuid('account-menus')) }),
	} as unknown as AcpRuntimeDependencies)
	return { runtime, account, listed, createSession }
}

it('lists the account’s provider, asks it with the account and replaces nothing', async () => {
	const { runtime, account, listed } = runtimeFor()
	try {
		const status = (await runtime.providerStatus()) as {
			available: { id: string }[]
			selected: { id: string; replaced?: unknown }
		}
		expect(status.available.map((row) => row.id)).toEqual(['openai', 'anthropic'])
		expect(status.selected).toEqual({ id: 'anthropic', model: 'claude-sonnet-4-5' })
		const catalogue = await runtime.models('anthropic')
		expect(catalogue.models.map((row) => row.id)).toEqual(['claude-sonnet-4-5'])
		expect(listed.map((item) => [item.apiKey, item.account])).toEqual([['work-key', account]])
		expect(JSON.stringify([status, catalogue])).not.toContain('work-key')
	} finally {
		await runtime.close()
	}
})

it('comes back to the account after another provider was chosen', async () => {
	const sessionId = asSessionId(fixtureUuid('account-menus'))
	const { runtime, account, createSession } = runtimeFor()
	try {
		await runtime.selectProvider(sessionId, 'openai', 'gpt-4o')
		await runtime.selectProvider(sessionId, 'anthropic', 'claude-sonnet-4-5')
		await runtime.gateway.prompt({
			sessionId,
			cwd: '/project',
			prompt: 'Fixture prompt; no real model request.',
			history: [],
			filesystem: undefined,
			signal: new AbortController().signal,
			onEvent: () => {},
			ask: async () => ({ kind: 'reject' }),
		})
		expect(createSession.mock.calls[0]?.[0].providers[0]).toEqual({
			id: 'anthropic',
			model: 'claude-sonnet-4-5',
			account,
		})
	} finally {
		await runtime.close()
	}
})
