import {
	type ChatCompletionParams,
	type StreamChunk,
	createRuntimeContextMessage,
} from '@namzu/sdk'
import { withoutListedSources } from '@namzu/sdk/reply-sources'
import { describe, expect, it, vi } from 'vitest'
import { AnthropicProvider } from '../client.js'
import { searchReplay } from '../search-replay.js'

const blocks = [
	{ type: 'server_tool_use', id: 'search-1', name: 'web_search', input: {} },
	{
		type: 'web_search_tool_result',
		tool_use_id: 'search-1',
		content: [
			{
				type: 'web_search_result',
				url: 'https://example.com',
				title: 'Source',
				encrypted_content: 'opaque-result',
			},
		],
	},
	{ type: 'text', text: '' },
]
const citation = {
	type: 'web_search_result_location',
	url: 'https://example.com',
	title: 'Source',
	cited_text: 'Found',
	encrypted_index: 'opaque-citation',
}
function fixture() {
	const events = [
		{ type: 'message_start', message: { id: 'm' } },
		...blocks.flatMap((b, index) => [
			{ type: 'content_block_start', index, content_block: b },
			...(index === 0
				? [
						{
							type: 'content_block_delta',
							index,
							delta: {
								type: 'input_json_delta',
								partial_json: '{"query":"test"}',
							},
						},
					]
				: []),
			...(index === 2
				? [
						{
							type: 'content_block_delta',
							index,
							delta: { type: 'text_delta', text: 'Found.' },
						},
						{
							type: 'content_block_delta',
							index,
							delta: { type: 'citations_delta', citation },
						},
					]
				: []),
			{ type: 'content_block_stop', index },
		]),
		{ type: 'message_delta', delta: { stop_reason: 'end_turn' } },
		{ type: 'message_stop' },
	]
	const create = vi.fn(async () =>
		(async function* () {
			for (const event of events) yield event
		})(),
	)
	const provider = new AnthropicProvider({ apiKey: 'fixture' })
	;(provider as unknown as { client: unknown }).client = {
		messages: { create },
	}
	return { provider, create }
}
async function collect(provider: AnthropicProvider, params: ChatCompletionParams) {
	const chunks: StreamChunk[] = []
	for await (const c of provider.chatStream(params)) chunks.push(c)
	return chunks
}
const request: ChatCompletionParams = {
	model: 'claude-sonnet-5',
	messages: [{ role: 'user', content: 'Search' }],
	webSearch: { mode: 'live' },
}
it('uses hosted search, emits activity without local calls, and preserves encrypted continuation', async () => {
	const { provider, create } = fixture()
	const chunks = await collect(provider, request)
	expect((create.mock.calls[0] as unknown as [Record<string, unknown>])[0].tools).toContainEqual({
		type: 'web_search_20250305',
		name: 'web_search',
	})
	expect(chunks.flatMap((c) => c.delta.toolCalls ?? [])).toEqual([])
	expect(chunks.flatMap((c) => (c.delta.hostedTool ? [c.delta.hostedTool.status] : []))).toEqual([
		'running',
		'completed',
	])
	// The query streams in as the block's input and is named on the result,
	// with the number of results the service returned.
	expect(chunks.flatMap((c) => c.delta.hostedTool ?? []).at(-1)).toEqual({
		id: 'search-1',
		name: 'web_search',
		status: 'completed',
		query: 'test',
		results: 1,
		sources: [expect.objectContaining({ url: expect.stringContaining('https://example.com') })],
	})
	const text = chunks.map((c) => c.delta.content ?? '').join('')
	expect(text).toContain('https://example.com')
	// The sources list is marked as the driver's own text; the model's is not.
	expect(
		chunks.flatMap((c) => (c.delta.content ? [[c.delta.content, c.delta.contentOrigin]] : [])),
	).toEqual([
		['Found.', undefined],
		[expect.stringContaining('https://example.com'), 'driver'],
	])
	// What it adds is what a host that lists the sources takes off again.
	expect(withoutListedSources(text, ['https://example.com'])).toBe('Found.')
	const replayState = chunks.find((c) => c.replayState)?.replayState
	const assistant = {
		role: 'assistant' as const,
		content: text,
		source: {
			type: 'model' as const,
			providerId: 'anthropic',
			model: request.model,
			chainIndex: 0,
			replayState,
		},
	}
	await collect(provider, {
		...request,
		messages: [...request.messages, assistant, { role: 'user', content: 'Continue' }],
	})
	const body = (create.mock.calls[1] as unknown as [Record<string, unknown>])[0]
	expect(JSON.stringify(body.messages)).toContain('opaque-result')
	expect(JSON.stringify(body.messages)).toContain('opaque-citation')
	expect(JSON.stringify(body.messages)).toContain('"query":"test"')
	await collect(provider, {
		...request,
		messages: [{ ...assistant, content: 'Edited answer' }],
	})
	expect(
		JSON.stringify((create.mock.calls[2] as unknown as [Record<string, unknown>])[0].messages),
	).not.toContain('opaque-result')
	await collect(provider, {
		...request,
		model: 'claude-opus-5',
		messages: [assistant],
	})
	expect(
		JSON.stringify((create.mock.calls[3] as unknown as [Record<string, unknown>])[0].messages),
	).not.toContain('opaque-result')
})
it('refuses cached mode, unknown models and proxy routes before network dispatch', async () => {
	const { provider, create } = fixture()
	expect(provider.supportsHostedWebSearchFor('custom-model', 'live')).toBe(false)
	expect(
		new AnthropicProvider({
			apiKey: 'fixture',
			baseURL: 'https://proxy.example',
		}).supportsHostedWebSearchFor(request.model, 'live'),
	).toBe(false)
	await expect(collect(provider, { ...request, webSearch: { mode: 'cached' } })).rejects.toThrow(
		/native search/,
	)
	expect(create).not.toHaveBeenCalled()
})

function answering(events: unknown[]) {
	const create = vi.fn(async () =>
		(async function* () {
			for (const event of events) yield event
		})(),
	)
	const provider = new AnthropicProvider({ apiKey: 'fixture' })
	;(provider as unknown as { client: unknown }).client = { messages: { create } }
	return { provider, create }
}
const textBlock = (index: number, ...pieces: string[]) => [
	{ type: 'content_block_start', index, content_block: { type: 'text', text: '' } },
	...pieces.map((text) => ({
		type: 'content_block_delta',
		index,
		delta: { type: 'text_delta', text },
	})),
	{ type: 'content_block_stop', index },
]
const searchBlock = (index: number) => [
	{ type: 'content_block_start', index, content_block: blocks[0] },
	{ type: 'content_block_stop', index },
	{ type: 'content_block_start', index: index + 1, content_block: blocks[1] },
	{ type: 'content_block_stop', index: index + 1 },
]
const ending = [
	{ type: 'message_delta', delta: { stop_reason: 'end_turn' } },
	{ type: 'message_stop' },
]

it.each([
	['a sentence that ended', 'I will look first.', 'The draft is ready.', '\n\n'],
	['text with no space at the seam', 'Looking', 'Ready', '\n\n'],
	['a line that already ended', 'Looking:\n', 'Ready', '\n'],
	['a sentence that runs on', 'The answer is ', 'forty two', ''],
	['a second text that begins its own line', 'Looking.', '\nReady', '\n'],
])('keeps texts around a search apart: %s', async (_name, before, after, seam) => {
	const { provider, create } = answering([
		{ type: 'message_start', message: { id: 'm' } },
		...textBlock(0, before),
		...searchBlock(1),
		...textBlock(3, after.slice(0, 2), after.slice(2)),
		...ending,
	])
	const chunks = await collect(provider, request)
	const text = chunks.map((c) => (c.delta.contentOrigin ? '' : (c.delta.content ?? ''))).join('')
	expect(text).toBe(`${before}${seam}${after}`)
	// The record of the response reads as the reply does, so the blocks are sent back.
	const content = chunks.map((c) => c.delta.content ?? '').join('')
	const replayState = chunks.find((c) => c.replayState)?.replayState
	await collect(provider, {
		...request,
		messages: [
			...request.messages,
			{
				role: 'assistant',
				content,
				source: {
					type: 'model',
					providerId: 'anthropic',
					model: request.model,
					chainIndex: 0,
					replayState,
				},
			},
			{ role: 'user', content: 'Continue' },
		],
	})
	const sent = JSON.stringify((create.mock.calls[1] as unknown as [unknown])[0])
	expect(sent).toContain('opaque-result')
})

it.each([
	['a space in a delta of its own', 'The answer is', [' ', '42.'], 'The answer is 42.'],
	['inside a code block', "```js\nconst a = 'he", ["llo'"], "```js\nconst a = 'hello'"],
	['a blank line split over two deltas', 'Look.', ['\n', '\nDone.'], 'Look.\n\nDone.'],
])('adds no break where none belongs: %s', async (_name, before, pieces, expected) => {
	const { provider } = answering([
		{ type: 'message_start', message: { id: 'm' } },
		...textBlock(0, before),
		...searchBlock(1),
		...textBlock(3, ...pieces),
		...ending,
	])
	const chunks = await collect(provider, request)
	expect(chunks.map((c) => (c.delta.contentOrigin ? '' : (c.delta.content ?? ''))).join('')).toBe(
		expected,
	)
})

it('does not part two text blocks with nothing between them', async () => {
	const { provider } = answering([
		{ type: 'message_start', message: { id: 'm' } },
		...textBlock(0, 'The report says '),
		...textBlock(1, 'revenue rose.'),
		...ending,
	])
	const chunks = await collect(provider, request)
	expect(chunks.map((c) => c.delta.content ?? '').join('')).toBe('The report says revenue rose.')
})

// A search asked for beside a client tool call: the service answers with the
// call and no result, and runs it on the next request if the call comes back
// followed by the tool results and nothing else.
describe('a search asked for beside another step', () => {
	const thought = (index: number, thinking = '') => [
		{
			type: 'content_block_start',
			index,
			content_block: { type: 'thinking', thinking: '', signature: '' },
		},
		...(thinking
			? [{ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking } }]
			: []),
		{ type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'sig' } },
		{ type: 'content_block_stop', index },
	]
	const input = (index: number, block: object, json: string) => [
		{ type: 'content_block_start', index, content_block: block },
		{ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: json } },
		{ type: 'content_block_stop', index },
	]
	const asked = (index: number) =>
		input(
			index,
			{ type: 'server_tool_use', id: 'search-1', name: 'web_search', input: {} },
			'{"query":"tide tables"}',
		)
	const called = (index: number) =>
		input(index, { type: 'tool_use', id: 'toolu_1', name: 'read', input: {} }, '{"path":"a.md"}')
	const answer = (index: number) => [
		{ type: 'content_block_start', index, content_block: blocks[1] },
		{ type: 'content_block_stop', index },
	]
	const stopped = (stop_reason: string) => [
		{ type: 'message_delta', delta: { stop_reason } },
		{ type: 'message_stop' },
	]

	/** The assistant message as the runtime records one reply. */
	async function reply(events: unknown[]) {
		const { provider } = answering([
			{ type: 'message_start', message: { id: 'm' } },
			...events,
			...stopped('tool_use'),
		])
		const chunks = await collect(provider, request)
		const text = chunks.map((c) => c.delta.content ?? '').join('')
		const reasoning = new Map<number, { type: 'thinking'; text?: string; signature?: string }>()
		for (const { delta } of chunks) {
			if (!delta.reasoning) continue
			const block = reasoning.get(delta.reasoning.index) ?? { type: 'thinking' as const }
			if (delta.reasoning.text) block.text = (block.text ?? '') + delta.reasoning.text
			if (delta.reasoning.signature) block.signature = delta.reasoning.signature
			reasoning.set(delta.reasoning.index, block)
		}
		const calls = chunks.flatMap((c) => c.delta.toolCalls ?? []).filter((c) => c.function?.name)
		const args = chunks
			.flatMap((c) => c.delta.toolCalls ?? [])
			.map((c) => c.function?.arguments ?? '')
			.join('')
		return {
			role: 'assistant' as const,
			content: text || null,
			...(reasoning.size > 0 ? { reasoning: [...reasoning.values()] } : {}),
			...(calls.length > 0
				? {
						toolCalls: calls.map((c) => ({
							id: c.id as string,
							type: 'function' as const,
							function: { name: c.function?.name as string, arguments: args },
						})),
					}
				: {}),
			source: {
				type: 'model' as const,
				providerId: 'anthropic',
				model: request.model,
				chainIndex: 0,
				replayState: chunks.filter((c) => c.replayState).at(-1)?.replayState,
			},
		}
	}

	const result = { role: 'tool' as const, toolCallId: 'toolu_1', content: 'read it' }
	const context = createRuntimeContextMessage('one job is still running', 'step-context')

	async function sent(
		messages: ChatCompletionParams['messages'],
		params: Partial<ChatCompletionParams> = {},
	) {
		const { provider, create } = answering([
			{ type: 'message_start', message: { id: 'm' } },
			...ending,
		])
		await collect(provider, { ...request, ...params, messages })
		return (create.mock.calls[0] as unknown as [{ messages: Wire[] }])[0].messages
	}
	type Wire = { role: string; content: string | Record<string, unknown>[] }
	const types = (message: Wire | undefined) =>
		Array.isArray(message?.content) ? message.content.map((b) => b.type) : message?.content

	it.each([
		[
			'thinking left out, no text',
			[...thought(0), ...asked(1), ...called(2)],
			['server_tool_use', 'tool_use'],
		],
		[
			'thinking left out, with text',
			[...thought(0), ...textBlock(1, 'Looking.'), ...asked(2), ...called(3)],
			['text', 'server_tool_use', 'tool_use'],
		],
		['no thinking, no text', [...asked(0), ...called(1)], ['server_tool_use', 'tool_use']],
		[
			'summarized thinking, no text',
			[...thought(0, 'Both at once.'), ...asked(1), ...called(2)],
			['thinking', 'server_tool_use', 'tool_use'],
		],
	])('goes back unanswered so it can run: %s', async (_name, events, expected) => {
		const messages = await sent([...request.messages, await reply(events), result])
		expect(types(messages[1])).toEqual(expected)
		expect(types(messages[2])).toEqual(['tool_result'])
		expect(messages).toHaveLength(3)
	})

	it('carries our own notes inside the tool result, outside the cached prefix', async () => {
		const first = await reply([...asked(0), ...called(1)])
		const messages = await sent(
			[
				...request.messages,
				first,
				result,
				createRuntimeContextMessage('the folder is read-only', 'turn-context'),
				context,
			],
			{ cacheControl: { type: 'auto' } },
		)
		expect(messages).toHaveLength(3)
		expect(types(messages[2])).toEqual(['tool_result'])
		const carried = JSON.stringify(messages[2])
		expect(carried).toContain('read it')
		expect(carried).toContain('the folder is read-only')
		expect(carried).toContain('one job is still running')
		expect(carried).not.toContain('cache_control')
		expect(JSON.stringify(messages[1])).toContain('cache_control')
	})

	it.each([
		[
			"the person's own message follows",
			[{ role: 'user' as const, content: 'Stop, not that' }],
			{},
		],
		[
			'guidance from the person follows',
			[createRuntimeContextMessage('Use the other file', 'steering')],
			{},
		],
		['the request cannot search', [], { webSearch: undefined }],
	])('is left out when %s', async (_name, after, params) => {
		const first = await reply([...asked(0), ...called(1)])
		const messages = await sent([...request.messages, first, result, ...after], params)
		expect(types(messages[1])).toEqual(['tool_use'])
		expect(types(messages[2])).toEqual(['tool_result'])
		expect(JSON.stringify(messages)).not.toContain('search-1')
	})

	it('brings its result once, named by its query, and both stay in later requests', async () => {
		const first = await reply([...thought(0), ...asked(1), ...called(2)])
		const { provider, create } = answering([
			{ type: 'message_start', message: { id: 'm' } },
			...answer(0),
			...textBlock(1, 'High water is at noon.'),
			...ending,
		])
		const chunks = await collect(provider, {
			...request,
			messages: [...request.messages, first, result, context],
		})
		expect(chunks.flatMap((c) => c.delta.hostedTool ?? [])).toEqual([
			{
				id: 'search-1',
				name: 'web_search',
				status: 'completed',
				query: 'tide tables',
				results: 1,
				sources: [{ url: 'https://example.com', title: 'Source' }],
			},
		])
		expect(create).toHaveBeenCalledTimes(1)

		const second = await reply([...answer(0), ...textBlock(1, 'High water is at noon.')])
		// The step context of the request before is gone; a recorded note stays.
		const messages = await sent(
			[
				...request.messages,
				first,
				result,
				createRuntimeContextMessage('the folder is read-only', 'turn-context'),
				second,
				{ role: 'user', content: 'Thanks' },
			],
			{ webSearch: undefined },
		)
		expect(types(messages[1])).toEqual(['server_tool_use', 'tool_use'])
		expect(types(messages[2])).toEqual(['tool_result'])
		expect(types(messages[3])).toEqual(['web_search_tool_result', 'text'])
		expect(messages[4]?.content).toBe('Thanks')
	})

	it('drops a result whose call the request no longer holds', async () => {
		const second = await reply([...answer(0), ...textBlock(1, 'High water is at noon.')])
		const messages = await sent([{ role: 'user', content: 'What had you found?' }, second])
		expect(types(messages[1])).toEqual(['text'])
	})

	it('leaves the call out when the reply after it does not hold the result', async () => {
		const first = await reply([...asked(0), ...called(1)])
		const messages = await sent([
			...request.messages,
			first,
			result,
			{ role: 'assistant', content: 'Read.' },
			{ role: 'user', content: 'Continue' },
		])
		expect(types(messages[1])).toEqual(['tool_use'])
	})

	it('puts the note of a tool it loaded beside no reference', async () => {
		const first = await reply([...asked(0), ...called(1)])
		// A replay record the message still agrees with, with the second call in it.
		const state = first.source.replayState as { blocks: Record<string, unknown>[] }
		const replayState: unknown = searchReplay(
			[...state.blocks, { type: 'tool_use', id: 'toolu_2', name: 'load', input: {} }],
			{ providerId: 'anthropic', model: request.model, chainIndex: 0 },
			'',
		)
		const loading = {
			...first,
			toolCalls: [
				...(first.toolCalls ?? []),
				{ id: 'toolu_2', type: 'function' as const, function: { name: 'load', arguments: '{}' } },
			],
			source: { ...first.source, replayState },
		}
		const create = vi.fn(async () =>
			(async function* () {
				yield { type: 'message_start', message: { id: 'm' } }
				yield* ending
			})(),
		)
		const provider = new AnthropicProvider({ apiKey: 'fixture', deferredToolLoading: true })
		;(provider as unknown as { client: unknown }).client = { messages: { create } }
		const tool = (name: string) => ({
			type: 'function' as const,
			function: { name, description: name, parameters: { type: 'object', properties: {} } },
		})
		await collect(provider, {
			...request,
			tools: [tool('read'), tool('load'), tool('ledger')],
			deferredTools: [tool('ledger')],
			messages: [
				...request.messages,
				loading,
				result,
				{
					role: 'tool',
					toolCallId: 'toolu_2',
					content: 'loaded',
					toolReferences: ['ledger'],
					revealNote: 'ledger is read-only today',
				},
			],
		})
		const messages = (create.mock.calls[0] as unknown as [{ messages: Wire[] }])[0].messages
		expect(types(messages[2])).toEqual(['tool_result', 'tool_result'])
		const [plain, referring] = messages[2]?.content as Record<string, unknown>[]
		expect(JSON.stringify(plain)).toContain('ledger is read-only today')
		expect(referring?.content).toEqual([{ type: 'tool_reference', tool_name: 'ledger' }])
	})
})

it('adds no list of addresses where the host lists the sources itself', async () => {
	const { provider, create } = fixture()
	const hosted: ChatCompletionParams = {
		...request,
		webSearch: { mode: 'live', sourcesListedByHost: true },
	}
	const chunks = await collect(provider, hosted)
	const text = chunks.map((c) => c.delta.content ?? '').join('')
	expect(text).toBe('Found.')
	// The source still arrives, as the citation the host lists.
	expect(chunks.flatMap((c) => (c.delta.citation ? [c.delta.citation.url] : []))).toEqual([
		'https://example.com',
	])
	// And the reply as recorded is still sent back with its search blocks.
	await collect(provider, {
		...hosted,
		messages: [
			...hosted.messages,
			{
				role: 'assistant',
				content: text,
				source: {
					type: 'model',
					providerId: 'anthropic',
					model: request.model,
					chainIndex: 0,
					replayState: chunks.find((c) => c.replayState)?.replayState,
				},
			},
			{ role: 'user', content: 'Continue' },
		],
	})
	expect(
		JSON.stringify((create.mock.calls[1] as unknown as [Record<string, unknown>])[0].messages),
	).toContain('opaque-result')
})

it('says where in the reply each cited passage begins', async () => {
	const cited = (index: number, text: string) => [
		{ type: 'content_block_start', index, content_block: { type: 'text', text: '' } },
		{ type: 'content_block_delta', index, delta: { type: 'citations_delta', citation } },
		{ type: 'content_block_delta', index, delta: { type: 'text_delta', text } },
		{ type: 'content_block_stop', index },
	]
	const { provider } = answering([
		{ type: 'message_start', message: { id: 'm' } },
		...textBlock(0, 'Here is the news. '),
		...cited(1, 'The first thing.'),
		...textBlock(2, '\n\nAnd then '),
		...cited(3, 'the second.'),
		...ending,
	])
	const chunks = await collect(provider, request)
	const text = chunks.map((c) => (c.delta.contentOrigin ? '' : (c.delta.content ?? ''))).join('')
	expect(
		chunks.flatMap((c) =>
			c.delta.citation ? [text.slice(c.delta.citation.answerOffset ?? -1)] : [],
		),
	).toEqual(['The first thing.\n\nAnd then the second.', 'the second.'])
})
