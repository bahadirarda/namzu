/**
 * Owner decision (2026-12-07): Desktop has workflows. Its send offers the `workflow` tool,
 * exactly as the terminal's does, by passing `workflowReview`; without it the kernel never lists
 * the tool and hypermode reads the "no workflow tool" text. These are the guard: the review
 * channel is present, it asks the person through the conversation after the turn that started
 * the run has ended, it reads the mode of the latest turn, and it says no, never yes, once
 * there is nobody to ask.
 */
import { type Message, asSessionId } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import type { Preferences } from '../../integrations/providers/index.js'
import { WORKFLOW_CAPABILITY } from '../../integrations/workflows/desktop.js'
import type { SendOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

function fixture(offers = true) {
	const sessionId = asSessionId(fixtureUuid('workflow-offer-owner'))
	const preferences: Preferences = {
		version: 3,
		providers: [{ id: 'zen', model: 'selected' }],
		allowCapabilityMismatch: true,
		subagents: { active: [] },
	}
	const sends: SendOptions[] = []
	const send = vi.fn((messages: readonly Message[], options: SendOptions) =>
		(async function* () {
			sends.push(options)
			options.onConversationMessages?.(messages)
			yield { kind: 'done', stopReason: 'end_turn' } as const
		})(),
	)
	const createSession = vi.fn(async () => ({
		hasProvider: true,
		errorHint: null,
		mcpFailed: [],
		close: vi.fn(async () => {}),
		reasoningEffortLevels: ['low'] as const,
		reasoningEffortDefault: 'low' as const,
		jobs: () => [],
		send,
	}))
	const runtime = createCliAcpRuntime(
		{
			config: {},
			formatter: { name: 'text', print: () => {}, info: () => {}, error: () => {} },
		},
		{
			probe: async () => ({
				preferences,
				detected: [
					{ entry: { id: 'zen', label: 'Zen', defaultModel: 'selected' }, apiKey: 'synthetic' },
				],
				needsRepickReason: null,
			}),
			createSession,
			describeReasoning: async () => ({ effortLevels: ['low'] as const, effortDefault: 'low' }),
			readPlugins: async () => ({ plugins: [], live: false, canChange: false }),
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (ctx: unknown) => ctx,
			resolveSession: async (wire: string) => ({ sessionId: asSessionId(wire) }),
		} as unknown as AcpRuntimeDependencies,
		{ clientOffers: (name: string) => offers && name === WORKFLOW_CAPABILITY },
	)
	const asked: unknown[] = []
	const prompt = (permissionMode: SendOptions['permissionMode'], signal?: AbortSignal) =>
		runtime.gateway.prompt({
			sessionId,
			prompt: 'Run the checks',
			cwd: '/project',
			history: [],
			filesystem: undefined,
			signal: signal ?? new AbortController().signal,
			onEvent: () => {},
			ask: async (request) => {
				asked.push(request)
				if (signal?.aborted) throw new Error('aborted')
				return { kind: 'approve' }
			},
			options: { permissionMode },
		})
	return { runtime, prompt, sends, asked }
}

const REQUEST = {
	toolCalls: [
		{ id: 'c1', name: 'workflow', input: { script: 'x' }, isDestructive: false, alwaysAsk: false },
	],
} as never

describe("Desktop's send offers the workflow tool", () => {
	it('passes a review channel on every turn', async () => {
		const f = fixture()
		try {
			await f.prompt('prompt')
			expect(
				f.sends[0]?.workflowReview,
				'the kernel lists the workflow tool only for this',
			).toBeDefined()
			expect(f.sends[0]?.workflowReview?.onPermission).toBeTypeOf('function')
		} finally {
			await f.runtime.close()
		}
	})

	it('does not offer it to an app that has not said it draws workflows', async () => {
		const f = fixture(false)
		try {
			await f.prompt('prompt')
			expect(f.sends[0]?.workflowReview).toBeUndefined()
		} finally {
			await f.runtime.close()
		}
	})

	it('asks the person after the starting turn ended, and reads the latest mode', async () => {
		const f = fixture()
		try {
			await f.prompt('auto')
			const review = f.sends[0]?.workflowReview
			expect(review?.currentPermissionMode()).toBe('auto')
			const answer = await review?.onPermission?.(REQUEST)
			expect(answer).toEqual({ kind: 'approve' })
			expect(f.asked).toHaveLength(1)
			await f.prompt('prompt')
			expect(review?.currentPermissionMode(), 'one channel follows the conversation').toBe('prompt')
		} finally {
			await f.runtime.close()
		}
	})

	it('says no, not yes, when the turn that owned the question was stopped', async () => {
		const f = fixture()
		const stop = new AbortController()
		try {
			await f.prompt('prompt', stop.signal)
			const review = f.sends[0]?.workflowReview
			stop.abort()
			const answer = await review?.onPermission?.(REQUEST)
			expect(answer?.kind).toBe('reject')
		} finally {
			await f.runtime.close()
		}
	})
})
