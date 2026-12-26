import { describe, expect, it } from 'vitest'

import { OLLAMA_CAPABILITIES, OllamaProvider } from '../client.js'

/**
 * By default this driver omits `params.tools`, so no tool schema reaches the
 * model. That is a legitimate state — and it is only legitimate while the
 * capability flags say so.
 *
 * The runtime reads `supportsTools` and, when tools are registered against
 * a driver that declares false, strips every tool surface from the prompt
 * and the request so the model is never told about tools it cannot call.
 * A flag flipped ahead of the mapping would send the model a catalogue the
 * driver then drops: the model calls a tool, nothing carries the call, and
 * the run stalls in a loop with no error to read.
 */

describe('the declared capabilities are the honest ones', () => {
	it('does not claim tools, because none are mapped', () => {
		expect(OLLAMA_CAPABILITIES.supportsTools).toBe(false)
	})

	it('does not claim function calling either', () => {
		// The two are separate flags and the runtime reads both; claiming
		// one without the other would tell it a half-truth.
		expect(OLLAMA_CAPABILITIES.supportsFunctionCalling).toBe(false)
	})

	it('claims the streaming it does implement', () => {
		expect(OLLAMA_CAPABILITIES.supportsStreaming).toBe(true)
	})

	it('claims vision, since attachments are mapped (images.test.ts pins the mapping)', () => {
		expect(OLLAMA_CAPABILITIES.supportsVision).toBe(true)
	})

	it('does not claim documents', () => {
		expect(OLLAMA_CAPABILITIES.supportsDocuments).toBe(false)
	})

	it('answers every flag the negotiation reads', () => {
		// An absent flag defaults to permissive, so a missing one is not a
		// neutral omission — it is a claim.
		for (const flag of [
			'supportsTools',
			'supportsStreaming',
			'supportsFunctionCalling',
			'supportsVision',
			'supportsDocuments',
		] as const) {
			expect(typeof OLLAMA_CAPABILITIES[flag]).toBe('boolean')
		}
	})
})

it('only maps native calls on opt-in, preserving their ids and linking results by tool name', async () => {
	const sent: Record<string, unknown>[] = []
	const fetch: typeof globalThis.fetch = async (_url, init) => {
		sent.push(JSON.parse(String(init?.body)))
		return new Response(
			`${JSON.stringify({
				message: {
					role: 'assistant',
					content: '',
					tool_calls: [
						{
							id: 'provided',
							function: { name: 'look', arguments: { at: 1 } },
						},
						{ function: { name: 'look', arguments: { at: 2 } } },
					],
				},
				done: true,
				done_reason: 'stop',
			})}\n`,
		)
	}
	const tool = {
		type: 'function' as const,
		function: {
			name: 'look',
			description: 'Look',
			parameters: { type: 'object' },
		},
	}
	const params = { model: 'local', messages: [], tools: [tool] }
	const plain = new OllamaProvider({ fetch })
	for await (const chunk of plain.chatStream(params)) expect(chunk.delta.toolCalls).toBeUndefined()
	expect(sent[0]).not.toHaveProperty('tools')
	const enabled = new OllamaProvider({ fetch, enableTools: true })
	expect(enabled.capabilities).toMatchObject({
		supportsTools: true,
		supportsFunctionCalling: true,
	})
	const chunks = []
	for await (const chunk of enabled.chatStream(params)) chunks.push(chunk)
	expect(sent[1]?.tools).toEqual([tool])
	const calls = chunks.flatMap((chunk) => chunk.delta.toolCalls ?? [])
	expect(calls).toMatchObject([
		{
			index: 0,
			id: 'provided',
			function: { name: 'look', arguments: '{"at":1}' },
		},
		{
			index: 1,
			id: expect.any(String),
			function: { name: 'look', arguments: '{"at":2}' },
		},
	])
	expect(calls[1]?.id).not.toBe('provided')
	expect(chunks.flatMap((chunk) => chunk.delta.toolCallEnd ?? [])).toEqual([
		{ index: 0, id: 'provided', standsAlone: true },
		{ index: 1, id: calls[1]?.id, standsAlone: true },
	])
	expect(chunks.at(-1)?.finishReason).toBe('tool_calls')
	for await (const _chunk of enabled.chatStream({
		...params,
		toolChoice: 'none',
		messages: [
			{
				role: 'assistant',
				content: null,
				toolCalls: [
					{
						type: 'function',
						id: 'provided',
						function: { name: 'look', arguments: '{"at":1}' },
					},
				],
			},
			{ role: 'tool', toolCallId: 'provided', content: 'Image unavailable' },
		],
	})) {
		/* drain */
	}
	expect(sent[2]).not.toHaveProperty('tools')
	expect(sent[2]?.messages).toEqual([
		{
			role: 'assistant',
			content: '',
			tool_calls: [{ id: 'provided', function: { name: 'look', arguments: { at: 1 } } }],
		},
		{
			role: 'tool',
			content: 'Image unavailable',
			tool_name: 'look',
			tool_call_id: 'provided',
		},
	])
})
