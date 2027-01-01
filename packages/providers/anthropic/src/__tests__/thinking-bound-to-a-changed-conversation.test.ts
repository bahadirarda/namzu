import Anthropic from '@anthropic-ai/sdk'
import {
	type ChatCompletionParams,
	type Logger,
	NOOP_LOGGER,
	ProviderRequestError,
	type StreamChunk,
} from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { AnthropicProvider } from '../client.js'
import type { AnthropicConfig } from '../types.js'

/**
 * Opus 5.6 and Sonnet 5.6 refuse a request whose system prompt, tools or earlier messages
 * changed since its thinking was produced. The service's own setting drops the blocks that no
 * longer fit.
 */

/**
 * The documented 400, from
 * platform.claude.com/docs/en/build-with-claude/preserved-thinking/fix-bound-to-a-different-conversation.
 * The last sentence is added when the request did not send the beta header.
 */
const BOUND_THINKING_REFUSAL =
	'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block". That setting requires the `thinking-binding-controls-2026-08-01` value in the `anthropic-beta` header.'
const BINDING_BETA = 'thinking-binding-controls-2026-08-01'
const SETTING = { prefix_mismatch_behavior: 'drop_block' }

interface Body {
	thinking?: { type: string; display?: string; block_binding?: unknown }
	messages: unknown[]
}

/** A reply that asks for a search beside a tool call, which leaves the search waiting. */
const searching = [
	{ type: 'message_start', message: { id: 'm', usage: { input_tokens: 1, output_tokens: 1 } } },
	{
		type: 'content_block_start',
		index: 0,
		content_block: { type: 'server_tool_use', id: 'search-1', name: 'web_search', input: {} },
	},
	{
		type: 'content_block_delta',
		index: 0,
		delta: { type: 'input_json_delta', partial_json: '{"query":"tide tables"}' },
	},
	{ type: 'content_block_stop', index: 0 },
	{
		type: 'content_block_start',
		index: 1,
		content_block: { type: 'tool_use', id: 'toolu_1', name: 'read', input: {} },
	},
	{
		type: 'content_block_delta',
		index: 1,
		delta: { type: 'input_json_delta', partial_json: '{}' },
	},
	{ type: 'content_block_stop', index: 1 },
	{ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } },
	{ type: 'message_stop' },
]

const refusal = (message: string) =>
	Anthropic.APIError.generate(
		400,
		{ type: 'error', error: { type: 'invalid_request_error', message } },
		message,
		new Headers(),
	)

const reply = [
	{ type: 'message_start', message: { id: 'm', usage: { input_tokens: 1, output_tokens: 1 } } },
	{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
	{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } },
	{ type: 'content_block_stop', index: 0 },
	{ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
	{ type: 'message_stop' },
]

/** A stand-in service that refuses what `refuse` words a refusal for. */
function service(
	refuse: (body: Body) => string | undefined,
	config: Partial<AnthropicConfig> = { apiKey: 'fixture' },
	events: object[] = reply,
) {
	const bodies: Body[] = []
	const betas: (string | undefined)[] = []
	const warnings: string[] = []
	const logger: Logger = { ...NOOP_LOGGER, warn: (message) => void warnings.push(message) }
	const create = vi.fn(async (body: Body, options?: { headers?: Record<string, string> }) => {
		bodies.push(structuredClone(body))
		betas.push(options?.headers?.['anthropic-beta'])
		const message = refuse(body)
		if (message !== undefined) throw refusal(message)
		return (async function* () {
			for (const event of events) yield event
		})()
	})
	const provider = new AnthropicProvider({ ...config, logger } as AnthropicConfig)
	;(provider as unknown as { client: unknown }).client = { messages: { create } }
	return { provider, bodies, betas, warnings }
}

/** Refused until the request leaves the service to drop what no longer fits. */
const changedPrefix = (body: Body) =>
	body.thinking?.block_binding ? undefined : BOUND_THINKING_REFUSAL

const request = (cacheKey: string, model = 'claude-opus-5-6'): ChatCompletionParams => ({
	model,
	cacheKey,
	thinking: { type: 'adaptive', display: 'summarized' },
	messages: [
		{ role: 'system', content: 'Changed since the thinking.' },
		{ role: 'user', content: 'go' },
		{ role: 'assistant', content: 'done' },
		{ role: 'user', content: 'and now' },
	],
})

/** A request whose history holds a search that still waits, as the driver recorded it. */
async function waitingSearch(cacheKey: string): Promise<ChatCompletionParams> {
	const { provider } = service(() => undefined, { apiKey: 'fixture' }, searching)
	const params: ChatCompletionParams = {
		model: 'claude-opus-5-6',
		cacheKey,
		webSearch: { mode: 'live' },
		messages: [{ role: 'user', content: 'Look it up and read it.' }],
	}
	let replayState: unknown
	for await (const chunk of provider.chatStream(params))
		replayState = chunk.replayState ?? replayState
	return {
		...params,
		messages: [
			...params.messages,
			{
				role: 'assistant',
				content: null,
				toolCalls: [
					{ id: 'toolu_1', type: 'function', function: { name: 'read', arguments: '{}' } },
				],
				source: {
					type: 'model',
					providerId: 'anthropic',
					model: 'claude-opus-5-6',
					chainIndex: 0,
					replayState,
				},
			},
			{ role: 'tool', toolCallId: 'toolu_1', content: 'read it' },
		],
	} as ChatCompletionParams
}

const searches = (body: Body) => JSON.stringify(body.messages).includes('"server_tool_use"')

async function text(stream: AsyncIterable<StreamChunk>): Promise<string> {
	let said = ''
	for await (const chunk of stream) said += chunk.delta.content ?? ''
	return said
}

describe('thinking bound to a conversation that has since changed', () => {
	it('is sent once more with the service dropping it, and stays so for the conversation', async () => {
		const { provider, bodies, betas } = service(changedPrefix)

		expect(await text(provider.chatStream(request('kept')))).toBe('Done.')
		expect(bodies).toHaveLength(2)
		expect(bodies[1]?.thinking).toEqual({
			type: 'adaptive',
			display: 'summarized',
			block_binding: SETTING,
		})
		expect(betas).toEqual([undefined, BINDING_BETA])
		// Nothing else of the request moves.
		const { thinking: _first, ...first } = bodies[0] as Body & { diagnostics?: unknown }
		const { thinking: _second, ...second } = bodies[1] as Body & { diagnostics?: unknown }
		expect(second).toEqual(first)

		// The change stays in the history, so the next request asks from the start.
		await text(provider.chatStream(request('kept')))
		expect(bodies).toHaveLength(3)
		expect(bodies[2]?.thinking?.block_binding).toEqual(SETTING)
		expect(betas[2]).toBe(BINDING_BETA)

		// Another conversation, and another model, are asked as before.
		await text(provider.chatStream(request('other')))
		expect(bodies[3]?.thinking?.block_binding).toBeUndefined()
		await text(provider.chatStream(request('kept', 'claude-sonnet-5-6')))
		expect(bodies[5]?.thinking?.block_binding).toBeUndefined()
	})

	it('names adaptive thinking when the request set no thinking', async () => {
		const { provider, bodies } = service(changedPrefix)
		const { thinking: _, ...unset } = request('unset')
		await text(provider.chatStream(unset))
		expect(bodies[1]?.thinking).toEqual({ type: 'adaptive', block_binding: SETTING })
	})

	it('goes beside the subscription betas', async () => {
		const { provider, betas } = service(changedPrefix, { authToken: 'fixture' })
		await text(provider.chatStream(request('subscription')))
		expect(betas[1]).toBe(`claude-code-20250219,oauth-2025-04-20,${BINDING_BETA}`)
	})

	it.each([
		['a compatible endpoint', { apiKey: 'fixture', compatibleEndpoint: true }],
		['another address', { apiKey: 'fixture', baseURL: 'https://gateway.example' }],
	])('sends no setting and no beta to %s', async (_name, config) => {
		const { provider, bodies, betas } = service(changedPrefix, config)
		await expect(text(provider.chatStream(request('elsewhere')))).rejects.toMatchObject({
			status: 400,
			detail: expect.stringContaining('bound to a different conversation'),
		})
		expect(bodies).toHaveLength(1)
		expect(betas).toEqual([undefined])
	})

	it('gives back the first refusal when the setting is refused too, and stops asking', async () => {
		const { provider, bodies } = service((body) =>
			body.thinking?.block_binding
				? 'thinking.adaptive.block_binding: Extra inputs are not permitted'
				: BOUND_THINKING_REFUSAL,
		)
		const failure = await text(provider.chatStream(request('refused'))).catch((error) => error)
		expect(failure).toBeInstanceOf(ProviderRequestError)
		expect(failure.detail).toContain('bound to a different conversation')
		expect(bodies).toHaveLength(2)

		await expect(text(provider.chatStream(request('refused')))).rejects.toBeInstanceOf(
			ProviderRequestError,
		)
		expect(bodies).toHaveLength(3)
		expect(bodies[2]?.thinking?.block_binding).toBeUndefined()
	})

	it('keeps a search that still waits in the request it sends again', async () => {
		const params = await waitingSearch('searching')
		const { provider, bodies, warnings } = service(changedPrefix)

		expect(await text(provider.chatStream(params))).toBe('Done.')
		expect(bodies.map(searches)).toEqual([true, true])
		expect(bodies.map((body) => body.thinking?.block_binding)).toEqual([undefined, SETTING])
		expect(warnings).toEqual([])
	})

	it('leaves out a search refused in the second request, and keeps the setting', async () => {
		const params = await waitingSearch('search-refused')
		const { provider, bodies, warnings } = service((body) => {
			if (!body.thinking?.block_binding) return BOUND_THINKING_REFUSAL
			return searches(body) ? 'messages.1: server_tool_use was not expected' : undefined
		})

		expect(await text(provider.chatStream(params))).toBe('Done.')
		expect(bodies.map(searches)).toEqual([true, true, false])
		expect(bodies[2]?.thinking?.block_binding).toEqual(SETTING)
		expect(warnings).toEqual([
			'anthropic: a waiting web search was refused, sending once more without it',
		])

		await text(provider.chatStream(request('after-the-search')))
		expect(bodies.at(-1)?.thinking?.block_binding).toEqual(SETTING)
	})

	it('keeps the setting when the second request is refused for something else', async () => {
		let faulty = true
		const { provider, bodies } = service((body) => {
			if (!body.thinking?.block_binding) return BOUND_THINKING_REFUSAL
			return faulty ? 'messages.1.content.0: Could not process image' : undefined
		})

		// The caller is told of the fault it can repair.
		await expect(text(provider.chatStream(request('faulty')))).rejects.toMatchObject({
			detail: expect.stringContaining('Could not process image'),
		})
		faulty = false
		await text(provider.chatStream(request('faulty')))
		expect(bodies).toHaveLength(3)
		expect(bodies[2]?.thinking?.block_binding).toEqual(SETTING)
		await text(provider.chatStream(request('another')))
		expect(bodies.at(-1)?.thinking?.block_binding).toEqual(SETTING)
	})

	it('drops a remembered setting that the service has stopped taking', async () => {
		let taken = true
		const { provider, bodies } = service((body) => {
			if (!body.thinking?.block_binding) return BOUND_THINKING_REFUSAL
			return taken ? undefined : 'thinking.adaptive.block_binding: Extra inputs are not permitted'
		})
		await text(provider.chatStream(request('withdrawn')))
		taken = false
		await expect(text(provider.chatStream(request('withdrawn')))).rejects.toBeInstanceOf(
			ProviderRequestError,
		)
		await expect(text(provider.chatStream(request('withdrawn')))).rejects.toMatchObject({
			detail: expect.stringContaining('bound to a different conversation'),
		})
		expect(bodies).toHaveLength(4)
		expect(bodies[3]?.thinking?.block_binding).toBeUndefined()
	})

	it('sends another address no setting remembered for the same conversation', async () => {
		await text(service(changedPrefix).provider.chatStream(request('both-addresses')))
		const elsewhere = service(() => undefined, {
			apiKey: 'fixture',
			baseURL: 'https://gateway.example',
		})
		await text(elsewhere.provider.chatStream(request('both-addresses')))
		expect(elsewhere.bodies[0]?.thinking?.block_binding).toBeUndefined()
		expect(elsewhere.betas).toEqual([undefined])
	})
})
