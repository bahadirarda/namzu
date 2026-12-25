import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ChatCompletionParams } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { AnthropicProvider } from '../client.js'
import type { AnthropicConfig } from '../types.js'

type Body = {
	tools?: { name: string; defer_loading?: boolean; eager_input_streaming?: boolean }[]
	messages: { content: unknown }[]
}

const tool = (name: string) => ({
	type: 'function' as const,
	function: { name, description: name, parameters: { type: 'object', properties: {} } },
})

/** A provider whose service takes every request, after the refusals given. */
function rig(config: Partial<AnthropicConfig>, refusals: string[] = []) {
	const provider = new AnthropicProvider({ apiKey: 'test-key', ...config })
	const bodies: Body[] = []
	;(provider as unknown as { client: unknown }).client = {
		messages: {
			create: vi.fn(async (body: Body) => {
				bodies.push(body)
				const refusal = refusals.shift()
				if (refusal) throw Object.assign(new Error(refusal), { status: 400 })
				return (async function* () {
					yield { type: 'message_stop' }
				})()
			}),
		},
	}
	return { provider, bodies }
}

async function send(provider: AnthropicProvider, params: Partial<ChatCompletionParams>) {
	for await (const _ of provider.chatStream({
		model: 'claude-sonnet-4-5',
		messages: [{ role: 'user', content: 'q' }],
		...params,
	} as ChatCompletionParams)) {
		// drained
	}
}

/** `look` is always in front; `search` loads on request and one result has loaded it. */
const loaded: Partial<ChatCompletionParams> = {
	tools: [tool('look'), tool('search')],
	deferredTools: [tool('search'), tool('write')],
	messages: [
		{ role: 'user', content: 'q' },
		{
			role: 'assistant',
			content: null,
			toolCalls: [{ id: 't1', type: 'function', function: { name: 'look', arguments: '{}' } }],
		},
		{
			role: 'tool',
			toolCallId: 't1',
			content: 'loaded search',
			toolReferences: ['search'],
			revealNote: 'Search reads the index.',
		},
	],
}

const declared = (body: Body | undefined) =>
	body?.tools?.map((t) => [t.name, t.defer_loading === true])

describe('tools that load on request', () => {
	it('are declared held back, and loaded by a reference in the result', async () => {
		const { provider, bodies } = rig({ deferredToolLoading: true })
		await send(provider, loaded)

		expect(declared(bodies[0])).toEqual([
			['look', false],
			['search', true],
			['write', true],
		])
		expect(bodies[0]?.messages.at(-1)?.content).toMatchObject([
			{ type: 'tool_result', content: [{ type: 'tool_reference', tool_name: 'search' }] },
			{ type: 'text', text: expect.stringContaining('Search reads the index.') },
		])
	})

	it('go in the ordinary form where the service refuses that, and stay in it', async () => {
		const { provider, bodies } = rig({ deferredToolLoading: true }, [
			'tools.1.custom.defer_loading: Extra inputs are not permitted',
		])
		await send(provider, loaded)
		await send(provider, loaded)

		const ordinary = [
			['look', false],
			['search', false],
		]
		expect(bodies.slice(1).map(declared)).toEqual([ordinary, ordinary])
		expect(JSON.stringify(bodies[1])).not.toContain('tool_reference')
	})

	it('are not held back unless the host asked, nor for an older model', async () => {
		const unasked = rig({})
		await send(unasked.provider, loaded)
		const older = rig({ deferredToolLoading: true })
		await send(older.provider, { ...loaded, model: 'claude-3-7-sonnet-20250219' })

		for (const { bodies } of [unasked, older]) {
			expect(declared(bodies[0])).toEqual([
				['look', false],
				['search', false],
			])
		}
	})
})

describe('tool input streamed as it is written', () => {
	const eager = (body: Body | undefined) =>
		body?.tools?.map((t) => t.eager_input_streaming === true)

	// Last in this file: a refusal is remembered for the rest of the process.
	it('is asked of the vendor endpoint alone, and dropped once the service refuses it', async () => {
		const elsewhere = rig({ eagerToolInputStreaming: true, baseURL: 'https://gateway.test' })
		await send(elsewhere.provider, { tools: [tool('look')] })
		expect(eager(elsewhere.bodies[0])).toEqual([false])

		const { provider, bodies } = rig({ eagerToolInputStreaming: true }, [
			'tools.0.custom.eager_input_streaming: Extra inputs are not permitted',
		])
		await send(provider, { tools: [tool('look')] })
		await send(provider, { tools: [tool('look')] })
		expect(bodies.map(eager)).toEqual([[true], [false], [false]])
	})
})

describe('signs of life on a stream', () => {
	it('counts each data event, a ping among them, and no comment', async () => {
		const events = [
			': keep-alive',
			'event: ping\ndata: {"type":"ping"}',
			'event: ping\ndata: {"type":"ping"}',
			'event: message_start\ndata: {"type":"message_start","message":{"id":"m","usage":{"input_tokens":1}}}',
			'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}',
			'event: message_stop\ndata: {"type":"message_stop"}',
		]
		const server = createServer((req, res) => {
			req.resume()
			res.writeHead(200, { 'content-type': 'text/event-stream' })
			res.end(events.map((event) => `${event}\n\n`).join(''))
		})
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
		try {
			const provider = new AnthropicProvider({
				apiKey: 'test-key',
				baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
				maxRetries: 0,
			})
			const onStreamActivity = vi.fn()
			await send(provider, { onStreamActivity })
			expect(onStreamActivity).toHaveBeenCalledTimes(5)
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()))
		}
	})
})
