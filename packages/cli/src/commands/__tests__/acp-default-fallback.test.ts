import { asSessionId } from '@namzu/sdk'
import { expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import type { AgentSessionOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

const formatter = { name: 'text', print: () => {}, info: () => {}, error: () => {} }

// The saved default is the first service, whose sign-in expired, so discovery finds only Zen.
function build(desktop = true) {
	const sessionId = asSessionId(fixtureUuid('default-fallback-owner'))
	const createSession = vi.fn(
		async (_preferences: unknown, _detected: unknown, _options: AgentSessionOptions) => ({
			hasProvider: true,
			errorHint: null,
			mcpFailed: [],
			close: async () => {},
			jobs: () => [],
			send: async function* () {
				yield { kind: 'done', stopReason: 'end_turn' } as const
			},
		}),
	)
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter } as never,
		{
			probe: async () => ({
				preferences: {
					version: 3,
					providers: [{ id: 'anthropic', model: 'claude-sonnet-5-5' }],
					subagents: { active: [] },
				},
				detected: [
					{ entry: { id: 'zen', label: 'Zen', defaultModel: 'free' }, apiKey: 'synthetic' },
				],
				needsRepickReason: null,
			}),
			createSession,
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (ctx: unknown) => ctx,
			resolveSession: async () => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
		{ computerUse: desktop },
	)
	return { runtime, sessionId, createSession }
}

it('reports the service that stands in for a saved default whose sign-in is gone', async () => {
	const { runtime, sessionId } = build()
	try {
		const status = (await runtime.providerStatus(sessionId)) as { selected: unknown }
		expect(status.selected).toMatchObject({
			id: 'zen',
			replaced: { id: 'anthropic', label: 'Claude' },
		})
	} finally {
		await runtime.close?.()
	}
})

it('opens a conversation on the first available service, never on the missing one', async () => {
	const { runtime, sessionId, createSession } = build()
	try {
		await runtime.gateway.prompt({
			sessionId,
			cwd: '/project',
			prompt: 'test',
			history: [],
			filesystem: undefined,
			signal: new AbortController().signal,
			onEvent: () => {},
			ask: async () => ({ kind: 'reject' }),
		})
		const preferences = createSession.mock.calls[0]?.[0] as { providers: { id: string }[] }
		expect(preferences.providers[0]?.id).toBe('zen')
	} finally {
		await runtime.close?.()
	}
})

it('keeps the refusal for a client that is not the desktop app, which shows no notice', async () => {
	const { runtime, sessionId } = build(false)
	try {
		const status = (await runtime.providerStatus(sessionId)) as { selected: { id: string } }
		expect(status.selected.id).toBe('anthropic')
	} finally {
		await runtime.close?.()
	}
})
