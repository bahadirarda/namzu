import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MockLLMProvider, ProviderRegistry, createUserMessage } from '@namzu/sdk'
import { afterEach, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
} from '../../integrations/providers/index.js'
import type { AgentEvent, SendOptions } from '../agent.js'

vi.mock('../../integrations/subagents/runtime.js', () => ({
	createSubagentRuntime: async () => {
		throw new Error('This fixture isolates the main conversation tools')
	},
}))

const roots: string[] = []
afterEach(() => {
	vi.restoreAllMocks()
	for (const root of roots.splice(0)) removeTempDir(root)
})

const preferences: Preferences = {
	version: 3,
	providers: [{ id: 'zen', model: 'selected' }],
	subagents: { active: [] },
}
const detected: DetectedProvider[] = [
	{
		entry: PROVIDER_REGISTRY.zen,
		source: { kind: 'env', envName: 'OPENCODE_API_KEY' },
		apiKey: 'fixture-key',
		alternatives: [],
	},
]

const call = {
	toolCalls: [{ id: 'move', name: 'continue_in_worktree', args: {} }],
}

async function mount(provider: MockLLMProvider, options: Record<string, unknown>) {
	vi.spyOn(ProviderRegistry, 'create').mockReturnValue({ provider } as never)
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-worktree-move-session-'))
	roots.push(cwd)
	const { createAgentSession } = await import('../agent.js')
	return createAgentSession(preferences, detected, { cwd, ...options })
}

async function reply(
	session: Awaited<ReturnType<typeof mount>>,
	opts: SendOptions,
): Promise<AgentEvent[]> {
	const events: AgentEvent[] = []
	for await (const event of session.send([createUserMessage('Do this in a worktree')], opts))
		events.push(event)
	return events
}

it('is listed, not loaded, until it is needed, and is not mounted unless the host can move', async () => {
	for (const allow of [true, false]) {
		const provider = new MockLLMProvider({ turns: [{ text: 'Done.' }] })
		const session = await mount(provider, allow ? { allowWorktreeMove: true } : {})
		try {
			await reply(session, {})
			const request = provider.requests[0]
			expect(request?.tools?.map((tool) => tool.function.name)).not.toContain(
				'continue_in_worktree',
			)
			const prompt = JSON.stringify(request?.messages)
			const line =
				'Move this conversation into its own Git worktree; only when the person or project rules ask'
			if (allow) expect(prompt).toContain(line)
			else expect(prompt).not.toContain('continue_in_worktree')
		} finally {
			await session.close()
		}
	}
})

it('asks the host and ends the reply there, with no approval card', async () => {
	const provider = new MockLLMProvider({ turns: [call, { text: 'Not asked for.' }] })
	const session = await mount(provider, { allowWorktreeMove: true, toolLoading: 'eager' })
	const onWorktreeMove = vi.fn<NonNullable<SendOptions['onWorktreeMove']>>(async () => ({
		kind: 'queued',
	}))
	const onPermission = vi.fn(async () => ({ kind: 'approve' as const }))
	try {
		const events = await reply(session, { onWorktreeMove, onPermission, permissionMode: 'prompt' })
		expect(onWorktreeMove).toHaveBeenCalledTimes(1)
		expect(onPermission).not.toHaveBeenCalled()
		expect(provider.requests).toHaveLength(1)
		expect(events).toContainEqual(expect.objectContaining({ kind: 'done', stopReason: 'end_turn' }))
	} finally {
		await session.close()
	}
})

it('gives the model the refusal and goes on, and refuses in plan mode', async () => {
	for (const mode of ['prompt', 'plan'] as const) {
		const provider = new MockLLMProvider({ turns: [call, { text: 'Staying here.' }] })
		const session = await mount(provider, { allowWorktreeMove: true, toolLoading: 'eager' })
		const onWorktreeMove = vi.fn<NonNullable<SendOptions['onWorktreeMove']>>(async () => ({
			kind: 'rejected',
			reason: 'Stop the background work first.',
		}))
		try {
			await reply(session, {
				onWorktreeMove,
				onPermission: async () => ({ kind: 'approve' }),
				permissionMode: mode,
			})
			expect(provider.requests, mode).toHaveLength(2)
			expect(onWorktreeMove, mode).toHaveBeenCalledTimes(mode === 'plan' ? 0 : 1)
			if (mode === 'prompt')
				expect(JSON.stringify(provider.requests[1]?.messages)).toContain(
					'Stop the background work first.',
				)
		} finally {
			await session.close()
		}
	}
})
