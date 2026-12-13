import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { MockLLMProvider, registerMock } from '../../provider/index.js'
import { InMemorySessionLog } from '../../store/session-log/index.js'
import { testToolset } from '../../test-support/toolset.js'
import { generateSessionId } from '../../utils/id.js'
import {
	DEFAULT_MAX_ITERATIONS,
	DEFAULT_TIMEOUT_MS,
	DEFAULT_TOKEN_BUDGET,
	runAgent,
} from '../runAgent.js'

registerMock()

/**
 * `runAgent` used to stop a turn after 16 rounds, 200,000 tokens or five
 * minutes, which ends a real job in the middle. A turn now runs until the model
 * answers; only the token ceiling stays, and the three numbers are the caller's
 * to set.
 */
const ROUNDS = 24

function run(extra: { maxIterations?: number; tokenBudget?: number }) {
	const sessionId = generateSessionId()
	const provider = new MockLLMProvider({
		nextTurn: (_request, index) =>
			index < ROUNDS
				? {
						toolCalls: [{ name: 'observe', args: { index } }],
						usage: { promptTokens: 9_000, completionTokens: 1 },
					}
				: { text: 'finished', usage: { promptTokens: 9_000, completionTokens: 1 } },
	})
	const tools = testToolset({
		name: 'observe',
		description: 'Observe the next numbered sample.',
		inputSchema: z.object({ index: z.number() }),
		execute: async () => ({ success: true, output: 'seen' }),
	})
	return runAgent({
		provider,
		model: 'mock-model',
		prompt: 'Observe every sample, then finish.',
		toolsets: [tools],
		sessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		...extra,
	}).then((result) => ({ result, provider }))
}

describe('runAgent defaults for a long turn', () => {
	it('names no iteration or time cap, and a 5,000,000 token ceiling', () => {
		expect(DEFAULT_MAX_ITERATIONS).toBe(0)
		expect(DEFAULT_TIMEOUT_MS).toBe(0)
		expect(DEFAULT_TOKEN_BUDGET).toBe(5_000_000)
	})

	it('goes past the old 16 rounds when nothing is set', async () => {
		const { result, provider } = await run({})
		expect(result.turn.stopReason).toBe('end_turn')
		expect(result.output).toBe('finished')
		expect(provider.requests).toHaveLength(ROUNDS + 1)
	})

	it('still stops at 16 rounds when the caller asks for the old cap', async () => {
		const { result, provider } = await run({ maxIterations: 16 })
		expect(result.turn.stopReason).toBe('max_iterations')
		expect(provider.requests).toHaveLength(16)
	})

	it('still stops on the token ceiling', async () => {
		const { result } = await run({ tokenBudget: 50_000 })
		expect(result.turn.stopReason).toBe('token_budget')
	})
})
