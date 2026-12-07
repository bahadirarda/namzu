import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { fixtureId } from '../../../test-support/ids.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { MockTurn, ReasoningEffort } from '../../../types/provider/index.js'
import type { PrepareStep, SessionEvent, TurnConfig } from '../../../types/session/index.js'
import { drainQuery } from '../index.js'

/**
 * The journal recorded the model, the system prompt and the tool names of each
 * request but not the reasoning effort, so nobody could confirm afterwards which
 * level was sent. The envelope now carries it, and the digest that decides
 * whether a new envelope is written changes with it.
 */

let dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs = []
})

/** A provider whose second model offers fewer levels than the first. */
class NarrowMenu extends MockLLMProvider {
	override reasoningEffortLevelsFor(model: string): readonly ReasoningEffort[] | undefined {
		return model === 'mock-2' ? ['low', 'medium'] : undefined
	}
}

const probe = defineTool({
	name: 'probe',
	description: 'probes',
	inputSchema: z.object({}),
	category: 'analysis',
	permissions: [],
	readOnly: true,
	destructive: false,
	concurrencySafe: true,
	execute: async () => ({ success: true, output: 'ok' }),
})

const call = (id: string): MockTurn => ({
	toolCalls: [{ id, name: 'probe', args: {} }],
	finishReason: 'tool_calls',
})

type Envelope = Extract<SessionEvent, { type: 'request_envelope' }>

async function run(opts: { effort?: ReasoningEffort; turns: number; prepareStep?: PrepareStep }) {
	const provider = new NarrowMenu({
		turns: [...Array.from({ length: opts.turns }, (_, i) => call(`c${i}`)), { text: 'done' }],
	})
	const dir = await mkdtemp(join(tmpdir(), 'namzu-envelope-effort-'))
	dirs.push(dir)
	const seen: SessionEvent[] = []
	const turnConfig: TurnConfig = {
		model: 'mock',
		timeoutMs: 20_000,
		tokenBudget: 200_000,
		maxIterations: opts.turns + 2,
		...(opts.effort ? { effort: opts.effort } : {}),
	}
	await drainQuery(
		{
			provider,
			toolsets: [testToolset(probe)],
			turnConfig,
			agentId: 'a',
			agentName: 'A',
			messages: [createUserMessage('go')],
			workingDirectory: dir,
			sessionId: fixtureId.session('envelope-effort'),
			topicId: fixtureId.topic('envelope-effort'),
			projectId: fixtureId.project('envelope-effort'),
			tenantId: fixtureId.tenant('envelope-effort'),
			...(opts.prepareStep ? { prepareStep: opts.prepareStep } : {}),
		},
		(event: SessionEvent) => {
			seen.push(event)
		},
	)
	return {
		provider,
		envelopes: seen.filter((e): e is Envelope => e.type === 'request_envelope'),
	}
}

describe('the effort a request carries is in its envelope', () => {
	it('records the level that was sent', async () => {
		const { provider, envelopes } = await run({ effort: 'medium', turns: 1 })
		expect(envelopes).toHaveLength(1)
		expect(envelopes[0]?.effort).toBe('medium')
		expect(provider.requests[0]?.effort).toBe('medium')
	})

	it('leaves the field out when no effort was sent', async () => {
		const { envelopes } = await run({ turns: 1 })
		expect(envelopes).toHaveLength(1)
		expect(envelopes[0] && 'effort' in envelopes[0]).toBe(false)
	})

	it('writes no new envelope while the effort stays the same', async () => {
		const { envelopes } = await run({ effort: 'high', turns: 4 })
		expect(envelopes).toHaveLength(1)
	})

	it('records the level the model was moved to when its own menu is narrower', async () => {
		const { provider, envelopes } = await run({
			effort: 'high',
			turns: 4,
			prepareStep: ({ stepNumber }) => (stepNumber >= 3 ? { model: 'mock-2' } : {}),
		})
		expect(envelopes).toHaveLength(2)
		expect(envelopes[0]?.effort).toBe('high')
		expect(envelopes[1]?.model).toBe('mock-2')
		expect(envelopes[1]?.effort).toBe('medium')
		// What the envelope says is what the provider was handed on that request.
		const sent = provider.requests.map((request) => request.effort)
		expect(sent[(envelopes[0]?.iteration ?? 1) - 1]).toBe('high')
		expect(sent[(envelopes[1]?.iteration ?? 1) - 1]).toBe('medium')
	})
})
