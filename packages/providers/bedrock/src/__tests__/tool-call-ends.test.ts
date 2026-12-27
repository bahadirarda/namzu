import { describe, expect, it } from 'vitest'

import { BedrockProvider } from '../client.js'

/**
 * Bedrock closes each tool block on the wire (`contentBlockStop`). The driver
 * passes that on as the call's close, so a consumer can act on a call while the
 * reply goes on, and a block that is still open when the stream ends is not
 * closed for it.
 */
function providerOver(events: unknown[]): BedrockProvider {
	const provider = new BedrockProvider({ region: 'us-east-1' })
	;(provider as unknown as { client: unknown }).client = {
		send: async () => ({
			$metadata: { requestId: 'request-test' },
			stream: (async function* () {
				for (const e of events) yield e
			})(),
		}),
	}
	return provider
}

const toolStart = (index: number, id: string) => ({
	contentBlockStart: {
		contentBlockIndex: index,
		start: { toolUse: { toolUseId: id, name: 'read' } },
	},
})
const toolArgs = (index: number, input: string) => ({
	contentBlockDelta: { contentBlockIndex: index, delta: { toolUse: { input } } },
})
const stop = (index: number) => ({ contentBlockStop: { contentBlockIndex: index } })

async function labels(events: unknown[]): Promise<string[]> {
	const out: string[] = []
	for await (const chunk of providerOver(events).chatStream({
		model: 'anthropic.claude-haiku-4-5-20251001-v1:0',
		messages: [{ role: 'user', content: 'q' }],
	})) {
		for (const call of chunk.delta.toolCalls ?? [])
			out.push(`${call.id ? 'start' : 'args'}:${call.index}`)
		if (chunk.delta.toolCallEnd) out.push(`end:${chunk.delta.toolCallEnd.id}`)
		if (chunk.finishReason) out.push(`finish:${chunk.finishReason}`)
	}
	return out
}

describe('bedrock tool blocks', () => {
	it('closes each call when its block stops, before the reply ends', async () => {
		expect(
			await labels([
				toolStart(0, 'call_a'),
				toolArgs(0, '{"path":"a"}'),
				stop(0),
				toolStart(1, 'call_b'),
				toolArgs(1, '{"path":"b"}'),
				stop(1),
				{ messageStop: { stopReason: 'tool_use' } },
			]),
		).toEqual([
			'start:0',
			'args:0',
			'end:call_a',
			'start:1',
			'args:1',
			'end:call_b',
			'finish:tool_calls',
		])
	})

	it('does not close a block that never stopped, and ignores the stop of a text block', async () => {
		const seen = await labels([
			{ contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'hi' } } },
			stop(0),
			toolStart(1, 'call_a'),
			toolArgs(1, '{"path":'),
			{ messageStop: { stopReason: 'max_tokens' } },
		])
		expect(seen.filter((l) => l.startsWith('end:'))).toEqual([])
	})

	it('says a closed call needs nothing sent back beside it', async () => {
		const ends: unknown[] = []
		for await (const chunk of providerOver([
			toolStart(0, 'call_a'),
			toolArgs(0, '{}'),
			stop(0),
			{ messageStop: { stopReason: 'tool_use' } },
		]).chatStream({
			model: 'anthropic.claude-haiku-4-5-20251001-v1:0',
			messages: [{ role: 'user', content: 'q' }],
		})) {
			if (chunk.delta.toolCallEnd) ends.push(chunk.delta.toolCallEnd)
		}

		expect(ends).toEqual([{ index: 0, id: 'call_a', standsAlone: true }])
	})
})
