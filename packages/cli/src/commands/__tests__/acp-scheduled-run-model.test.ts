import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import { schedulePaths } from '../../schedule/paths.js'
import { writeRunModel } from '../../schedule/store/run-model.js'
import type { AgentSessionOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

const formatter = { name: 'text', print: () => {}, info: () => {}, error: () => {} }
const sessionId = asSessionId(fixtureUuid('scheduled-run-model'))
let home: string

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-run-model-'))
	vi.stubEnv('NAMZU_HOME', home)
	writeRunModel(schedulePaths(home), sessionId, { provider: 'codex', model: 'gpt-6.1-terra' })
})
afterEach(() => {
	vi.unstubAllEnvs()
})

// The saved default is the first service; `signedIn` lists the services discovery finds.
function build(signedIn: readonly string[]) {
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
					providers: [{ id: 'anthropic', model: 'claude-opus-5' }],
					subagents: { active: [] },
				},
				detected: signedIn.map((id) => ({
					entry: { id, label: id, defaultModel: 'default' },
					apiKey: 'synthetic',
				})),
				needsRepickReason: null,
			}),
			createSession,
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (ctx: unknown) => ctx,
			resolveSession: async () => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
		{ computerUse: true },
	)
	return { runtime, createSession }
}

const send = (runtime: ReturnType<typeof build>['runtime']) =>
	runtime.gateway.prompt({
		sessionId,
		cwd: '/project',
		prompt: 'and then?',
		history: [],
		filesystem: undefined,
		signal: new AbortController().signal,
		onEvent: () => {},
		ask: async () => ({ kind: 'reject' }),
	})

it('opens a scheduled run on the model it ran on, not on the saved default', async () => {
	const { runtime, createSession } = build(['anthropic', 'codex'])
	try {
		const status = (await runtime.providerStatus(sessionId)) as {
			selected: { id: string; model?: string }
			runSignedOut?: unknown
		}
		expect(status.selected).toMatchObject({ id: 'codex', model: 'gpt-6.1-terra' })
		expect(status.runSignedOut).toBeUndefined()
		await send(runtime)
		const preferences = createSession.mock.calls[0]?.[0] as {
			providers: { id: string; model?: string }[]
		}
		expect(preferences.providers[0]).toMatchObject({ id: 'codex', model: 'gpt-6.1-terra' })
	} finally {
		await runtime.close?.()
	}
})

it('reports nothing replaced for a run that goes on with its own model', async () => {
	// The saved default is gone; the run's own service is there.
	const { runtime } = build(['codex'])
	try {
		const status = (await runtime.providerStatus(sessionId)) as {
			selected: { id: string; replaced?: unknown }
		}
		expect(status.selected.id).toBe('codex')
		expect(status.selected.replaced).toBeUndefined()
	} finally {
		await runtime.close?.()
	}
})

it('never sends a follow-up to another service when the run service is signed out', async () => {
	const { runtime, createSession } = build(['anthropic'])
	try {
		const status = (await runtime.providerStatus(sessionId)) as { runSignedOut?: unknown }
		expect(status.runSignedOut).toEqual({ id: 'codex', label: 'ChatGPT' })
		await expect(send(runtime)).rejects.toThrow('This task ran on ChatGPT, which needs signing in.')
		expect(createSession).not.toHaveBeenCalled()
	} finally {
		await runtime.close?.()
	}
})
