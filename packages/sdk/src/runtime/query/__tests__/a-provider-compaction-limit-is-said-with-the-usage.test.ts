import { expect, it } from 'vitest'

import { CompactionConfigSchema } from '../../../config/runtime.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { SessionEvent } from '../../../types/session/index.js'
import { drainQuery } from '../index.js'
import { memorySession } from './support/session.js'

/**
 * A host that draws where summarising starts needs the limit the provider's
 * service states, which the window alone does not say.
 */
class LimitedProvider extends MockLLMProvider {
	constructor(private readonly limit: number | undefined) {
		super({ turns: [{ text: 'done' }] })
	}
	async resolveContextWindow(): Promise<number | undefined> {
		return 400_000
	}
	async resolveAutoCompactLimit(): Promise<number | undefined> {
		return this.limit
	}
}

async function usage(limit: number | undefined) {
	const events: SessionEvent[] = []
	await drainQuery(
		{
			...memorySession(),
			provider: new LimitedProvider(limit),
			agentId: 'a',
			agentName: 'A',
			workingDirectory: process.cwd(),
			messages: [createUserMessage('Say done.')],
			toolsets: [],
			turnConfig: {
				model: 'a-model-no-table-knows',
				tokenBudget: 0,
				timeoutMs: 0,
			},
			// The usage event carries context figures only when the turn compacts.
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
	return events.flatMap((event) => (event.type === 'token_usage_updated' ? [event] : []))
}

it('says what the stated limit holds the trigger to, at most 90% of the window', async () => {
	expect((await usage(250_000)).at(-1)?.providerCompactTokens).toBe(250_000)
	expect((await usage(399_000)).at(-1)?.providerCompactTokens).toBe(360_000)
})

it('says nothing when the service states no limit', async () => {
	const reported = await usage(undefined)
	expect(reported.length).toBeGreaterThan(0)
	expect(reported.some((event) => 'providerCompactTokens' in event)).toBe(false)
})
