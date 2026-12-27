import { afterEach, describe, expect, it, vi } from 'vitest'

import { DeepSeekProvider } from '../client.js'

/**
 * A reply of three tool calls on the DeepSeek wire, as recorded: the calls come
 * one after another and the wire has no close for each. A call's arguments are
 * whole once the next call has begun, or once the reply has finished by naming
 * its calls, so the driver closes each then and the consumer can act on it
 * while the reply goes on. A reply that ran out of room closes the calls before
 * the last and not the last, which may be cut off.
 */

const encoder = new TextEncoder()
const sse = (choice: Record<string, unknown>) =>
	`data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', choices: [choice] })}\n\n`
const call = (index: number, fragment: Record<string, unknown>) =>
	sse({ index: 0, delta: { tool_calls: [{ index, ...fragment }] } })
const start = (index: number, id: string) =>
	call(index, { id, type: 'function', function: { name: 'read', arguments: '' } })
const args = (index: number, text: string) => call(index, { function: { arguments: text } })

const USAGE = `data: ${JSON.stringify({
	id: 'chatcmpl-1',
	object: 'chat.completion.chunk',
	choices: [],
	usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
})}\n\n`

function reply(finish: string): string {
	return [
		start(0, 'call_a'),
		args(0, '{"path":'),
		args(0, '"a.ts"}'),
		start(1, 'call_b'),
		args(1, '{"path":'),
		args(1, '"b.ts"}'),
		start(2, 'call_c'),
		args(2, '{"path":"c.ts"}'),
		sse({ index: 0, delta: {}, finish_reason: finish }),
		USAGE,
		'data: [DONE]\n\n',
	].join('')
}

function serve(text: string) {
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async () => {
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(encoder.encode(text))
					controller.close()
				},
			})
			return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
		}),
	)
}

async function labels(): Promise<string[]> {
	const provider = new DeepSeekProvider({ apiKey: 'fixture', maxRetries: 0 })
	const out: string[] = []
	for await (const chunk of provider.chatStream({
		model: 'deepseek-chat',
		messages: [{ role: 'user', content: 'hi' }],
	})) {
		for (const tc of chunk.delta.toolCalls ?? []) {
			out.push(`${tc.id ? 'start' : 'args'}:${tc.index}`)
		}
		if (chunk.delta.toolCallEnd) out.push(`end:${chunk.delta.toolCallEnd.id}`)
		if (chunk.finishReason) out.push(`finish:${chunk.finishReason}`)
	}
	return out
}

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('DeepSeek: a tool call closes when the next one begins', () => {
	it('closes each call as the next starts, and the last when the reply names its calls', async () => {
		serve(reply('tool_calls'))
		expect(await labels()).toEqual([
			'start:0',
			'args:0',
			'args:0',
			'start:1',
			'end:call_a',
			'args:1',
			'args:1',
			'start:2',
			'end:call_b',
			'args:2',
			'finish:tool_calls',
			'end:call_c',
		])
	})

	it('does not close the last call of a reply that ran out of room', async () => {
		serve(reply('length'))
		const seen = await labels()
		expect(seen).toContain('end:call_a')
		expect(seen).toContain('end:call_b')
		expect(seen).not.toContain('end:call_c')
	})

	it('closes nothing early for a stream with no index on its calls', async () => {
		serve(
			[
				sse({
					index: 0,
					delta: {
						tool_calls: [
							{ id: 'call_a', type: 'function', function: { name: 'read', arguments: '{}' } },
						],
					},
				}),
				sse({
					index: 0,
					delta: {
						tool_calls: [
							{ id: 'call_b', type: 'function', function: { name: 'read', arguments: '{}' } },
						],
					},
				}),
				sse({ index: 0, delta: {}, finish_reason: 'tool_calls' }),
				'data: [DONE]\n\n',
			].join(''),
		)
		expect((await labels()).filter((l) => l.startsWith('end:'))).toEqual([])
	})
})

describe('DeepSeek: what a closed call needs beside it', () => {
	async function alone(text: string): Promise<unknown[]> {
		serve(text)
		const out: unknown[] = []
		for await (const chunk of new DeepSeekProvider({ apiKey: 'fixture', maxRetries: 0 }).chatStream(
			{
				model: 'deepseek-chat',
				messages: [{ role: 'user', content: 'hi' }],
			},
		)) {
			if (chunk.delta.toolCallEnd) out.push(chunk.delta.toolCallEnd.standsAlone)
		}
		return out
	}

	it('says a call the model did not reason before stands alone', async () => {
		expect(await alone(reply('tool_calls'))).toEqual([true, true, true])
	})

	it('does not say so of a call reasoned before, whose reasoning has to go back with it', async () => {
		const reasoned = sse({ index: 0, delta: { reasoning_content: 'read both first' } })

		expect(await alone(reasoned + reply('tool_calls'))).toEqual([undefined, undefined, undefined])
	})
})
