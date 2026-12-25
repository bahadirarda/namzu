import { describe, expect, it } from 'vitest'

import { CompactionConfigSchema } from '../../../config/runtime.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { SessionEvent } from '../../../types/session/events.js'
import { drainQuery } from '../index.js'
import { memorySession } from './support/session.js'

/**
 * A conversation can be past a size before its next turn has sent anything: the size was asked
 * for after the last reply. An estimate of the text may read far under what the provider counted,
 * so the turn starts from that count.
 */
class CountingProvider extends MockLLMProvider {
	constructor() {
		super({ turns: [{ text: 'done', usage: { promptTokens: 310_000, totalTokens: 310_010 } }] })
	}
	async resolveContextWindow(): Promise<number> {
		return 1_000_000
	}
}

async function secondTurn(options: { size?: number; model?: string; memory?: boolean }) {
	const session = memorySession()
	const events: SessionEvent[] = []
	const run = (text: string, model: string, size: number | undefined) =>
		drainQuery(
			{
				...session,
				provider: new CountingProvider(),
				agentId: 'a',
				agentName: 'A',
				workingDirectory: process.cwd(),
				messages: [createUserMessage(text)],
				toolsets: [],
				turnConfig: { model, tokenBudget: 0, timeoutMs: 0 },
				compactionConfig: CompactionConfigSchema.parse({
					strategy: 'structured',
					llmVerification: false,
					...(size !== undefined ? { autoCompactWindowTokens: size } : {}),
				}),
				retry: false,
				// It reads differently each turn, so the slot is written again before the first check.
				...(options.memory ? { workingMemoryProvider: () => `What matters now: ${text}` } : {}),
			},
			(event) => {
				events.push(event)
			},
		)
	await run('Read the first part.', 'the-model', undefined)
	events.length = 0
	await run('And the second.', options.model ?? 'the-model', options.size)
	const started = events.findIndex((event) => event.type === 'compaction_started')
	const replied = events.findIndex((event) => event.type === 'message_completed')
	return { started, replied }
}

describe('a size asked for after the last reply', () => {
	it('shortens the history before the next request goes out', async () => {
		const { started, replied } = await secondTurn({ size: 300_000 })
		expect(started).toBeGreaterThanOrEqual(0)
		expect(started).toBeLessThan(replied)
	})

	it('holds where the host adds a memory slot ahead of the history', async () => {
		const { started, replied } = await secondTurn({ size: 300_000, memory: true })
		expect(started).toBeGreaterThanOrEqual(0)
		expect(started).toBeLessThan(replied)
	})

	it('changes nothing while no size is asked for', async () => {
		expect((await secondTurn({})).started).toBe(-1)
	})

	it('does not carry one model’s count to another', async () => {
		expect((await secondTurn({ size: 300_000, model: 'another-model' })).started).toBe(-1)
	})
})
