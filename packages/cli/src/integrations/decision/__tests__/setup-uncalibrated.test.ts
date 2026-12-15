import { describe, expect, it } from 'vitest'
import { connectedNotice, testDecisionConnection } from '../setup.js'

describe('connection test with an uncalibrated server', () => {
	it('says no probabilities come back instead of plain Connected', async () => {
		const chat = {
			choices: [{ message: { content: '{"answer":"yes"}' } }],
		}
		const result = await testDecisionConnection(
			{ provider: 'local', url: 'http://127.0.0.1:11434', model: 'm', wire: 'chat' } as never,
			{},
			{
				fetch: (async () => new Response(JSON.stringify(chat))) as typeof fetch,
				readStoredKey: () => null,
			},
		)
		expect(result.ok).toBe(true)
		expect(connectedNotice(result)).toBe(
			'Connected, but this server returns no probabilities, so decisions stay with the rules.',
		)
	})
})
