import { asSessionId } from '@namzu/sdk'
import { expect, it } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import type { AgentSessionOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

const formatter = { name: 'text', print: () => {}, info: () => {}, error: () => {} }

type Send = (options: AgentSessionOptions) => AsyncGenerator<unknown>

function build(send: Send) {
	const sessionId = asSessionId(fixtureUuid('unsent-prompt-owner'))
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter } as never,
		{
			probe: async () => ({
				preferences: {
					version: 3,
					providers: [{ id: 'zen', model: 'free' }],
					subagents: { active: [] },
				},
				detected: [
					{ entry: { id: 'zen', label: 'Zen', defaultModel: 'free' }, apiKey: 'synthetic' },
				],
				needsRepickReason: null,
			}),
			createSession: async (
				_preferences: unknown,
				_detected: unknown,
				options: AgentSessionOptions,
			) => ({
				hasProvider: true,
				errorHint: null,
				mcpFailed: [],
				close: async () => {},
				jobs: () => [],
				send: () => send(options),
			}),
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (ctx: unknown) => ctx,
			resolveSession: async () => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
		{ computerUse: false },
	)
	const prompt = () =>
		runtime.gateway.prompt({
			sessionId,
			cwd: '/project',
			prompt: 'hello',
			history: [],
			filesystem: undefined,
			signal: new AbortController().signal,
			onEvent: () => {},
			ask: async () => ({ kind: 'reject' }),
		})
	return { runtime, prompt }
}

it('marks a prompt that fails before its turn starts as not sent', async () => {
	// The Windows lease claim refusing the log file: nothing was recorded yet.
	const { runtime, prompt } = build(async function* () {
		yield* []
		throw Object.assign(new Error("EPERM: operation not permitted, rename 'session.lease'"), {
			code: 'EPERM',
		})
	})
	try {
		const failure = await prompt().catch((error: unknown) => error)
		expect(failure).toBeInstanceOf(Error)
		expect((failure as Error).message).toMatch(/EPERM/)
		expect((failure as { data?: unknown }).data).toEqual({ notSent: true })
	} finally {
		await runtime.close?.()
	}
})

it('marks an error reported before the turn starts as not sent', async () => {
	const { runtime, prompt } = build(async function* () {
		yield { kind: 'error', message: 'Session is leased by another writer.' }
	})
	try {
		const failure = await prompt().catch((error: unknown) => error)
		expect((failure as { data?: unknown }).data).toEqual({ notSent: true })
	} finally {
		await runtime.close?.()
	}
})

it('does not mark a failure after the turn was recorded', async () => {
	const { runtime, prompt } = build(async function* (options) {
		yield* []
		options.onSessionEvent?.({ type: 'turn_started', turnId: 'turn-1' } as never)
		throw new Error('The provider stopped answering.')
	})
	try {
		const failure = await prompt().catch((error: unknown) => error)
		expect(failure).toBeInstanceOf(Error)
		expect((failure as { data?: unknown }).data).toBeUndefined()
	} finally {
		await runtime.close?.()
	}
})
