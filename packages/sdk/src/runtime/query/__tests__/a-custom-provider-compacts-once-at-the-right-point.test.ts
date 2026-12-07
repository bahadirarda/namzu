import { expect, it } from 'vitest'
import { z } from 'zod'

import { CompactionConfigSchema } from '../../../config/runtime.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { testToolset } from '../../../test-support/toolset.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { SessionEvent } from '../../../types/session/index.js'
import { drainQuery } from '../index.js'
import { memorySession } from './support/session.js'

/**
 * A custom endpoint on a small window: the system prompt and tool list are a
 * large share of it, so the old trigger (half the window) left a few thousand
 * tokens of conversation, and every pass shed about as little. The trigger now
 * keeps half of what is left after that fixed prompt for the conversation, and
 * a pass is not repeated until the conversation has grown.
 */

const WINDOW = 60_000

class WindowedProvider extends MockLLMProvider {
	constructor(reads: number) {
		super({
			turns: [
				...Array.from({ length: reads }, (_, i) => ({
					toolCalls: [{ id: `read-${i}`, name: 'read', args: {} }],
				})),
				{ text: 'ALL_READ' },
			],
		})
	}
	// What an endpoint's model list states for a model Namzu has no row for.
	async resolveContextWindow(): Promise<number | undefined> {
		return WINDOW
	}
}

async function run(reads: number) {
	const events: SessionEvent[] = []
	const provider = new WindowedProvider(reads)
	const result = await drainQuery(
		{
			...memorySession(),
			provider,
			agentId: 'a',
			agentName: 'A',
			workingDirectory: process.cwd(),
			// About 24k tokens that every call carries, 40% of the window.
			systemPrompt: 'Standing instructions. '.repeat(4_200),
			messages: [createUserMessage('Read every file.')],
			toolsets: [
				testToolset({
					name: 'read',
					description: 'Read one file',
					inputSchema: z.object({}),
					// About 2.5k tokens a file.
					execute: async () => ({ success: true, output: 'file contents. '.repeat(700) }),
				}),
			],
			turnConfig: {
				model: 'a-model-no-table-knows',
				maxIterations: 60,
				tokenBudget: 0,
				timeoutMs: 0,
			},
			compactionConfig: CompactionConfigSchema.parse({
				strategy: 'structured',
				llmVerification: false,
			}),
			retry: false,
		},
		(event) => {
			events.push(event)
		},
	)
	return { result, events }
}

it('compacts at the derived trigger of the provider-stated window, then waits for the conversation to grow', async () => {
	const { result, events } = await run(40)
	expect(result.stopReason).toBe('end_turn')
	const done = events.flatMap((event) => (event.type === 'compaction_completed' ? [event] : []))
	expect(done.length).toBeGreaterThanOrEqual(1)
	for (const event of done) {
		expect(event.contextWindowTokens).toBe(WINDOW)
		expect(event.windowSource).toBe('provider')
	}
	// The trigger keeps half of the 36k not taken by the fixed prompt for the conversation, not a
	// bare half of the window: nothing runs below 40k, the reply's room being the ceiling.
	expect(done[0]?.tokensBefore ?? 0).toBeGreaterThanOrEqual(40_000)
	// One read is about 2.5k tokens, so the pass came within one read of the trigger. Half the
	// window as the trigger would have run it at about 30k, around the third read.
	expect(done[0]?.tokensBefore ?? 0).toBeLessThan(45_000)
	// Never again right after: the conversation grew by at least 5% of the window between passes.
	for (let i = 1; i < done.length; i++) {
		const previous = done[i - 1]
		const current = done[i]
		expect(current?.iteration ?? 0).toBeGreaterThan((previous?.iteration ?? 0) + 1)
	}
})
