import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import {
	type ChatCompletionParams,
	type Logger,
	MCPReconnectOptionsSchema,
	NOOP_LOGGER,
	type StreamChunk,
	defineTool,
	drainQuery,
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
	toolset,
} from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AnthropicProvider } from '../client.js'

/**
 * A search asked for beside a client tool call goes back unanswered so that the
 * service runs it. Should the service refuse that request as invalid, the one
 * request is sent again without the call.
 */

interface Body {
	messages: { role: string; content: string | { type: string; id?: string }[] }[]
}

const block = (index: number, content_block: object, json?: string) => [
	{ type: 'content_block_start', index, content_block },
	...(json
		? [
				{
					type: 'content_block_delta',
					index,
					delta: { type: 'input_json_delta', partial_json: json },
				},
			]
		: []),
	{ type: 'content_block_stop', index },
]
const reply = (stop_reason: string, ...blocks: object[][]) => [
	{ type: 'message_start', message: { id: 'm', usage: { input_tokens: 1, output_tokens: 1 } } },
	...blocks.flat(),
	{ type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 1 } },
	{ type: 'message_stop' },
]
const searchCall = block(
	0,
	{ type: 'server_tool_use', id: 'search-1', name: 'web_search', input: {} },
	'{"query":"tide tables"}',
)
const toolCall = (index: number, id: string) =>
	block(index, { type: 'tool_use', id, name: 'read', input: {} }, '{}')
const spoken = [
	{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
	{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } },
	{ type: 'content_block_stop', index: 0 },
]
const both = reply('tool_use', searchCall, toolCall(1, 'toolu_1'))
const done = reply('end_turn', spoken)

const refusal = (status: number, message = 'messages.1: server_tool_use was not expected') =>
	Anthropic.APIError.generate(
		status,
		{ type: 'error', error: { type: 'invalid_request_error', message } },
		message,
		new Headers(),
	)

const waits = (body: Body) => JSON.stringify(body.messages).includes('"server_tool_use"')

/** A stand-in service: `answer` returns a reply's events, or throws what the service would. */
function service(answer: (body: Body, at: number) => object[]) {
	const bodies: Body[] = []
	const warnings: string[] = []
	const logger: Logger = { ...NOOP_LOGGER, warn: (message) => void warnings.push(message) }
	const create = vi.fn(async (body: Body) => {
		bodies.push(structuredClone(body))
		const events = answer(body, bodies.length - 1)
		return (async function* () {
			for (const event of events) yield event
		})()
	})
	const build = () => {
		const provider = new AnthropicProvider({ apiKey: 'fixture', logger })
		;(provider as unknown as { client: unknown }).client = { messages: { create } }
		return provider
	}
	return { build, bodies, warnings }
}

/** The history after a reply that asked for a search beside a tool call. */
const waiting: ChatCompletionParams['messages'] = [
	{ role: 'user', content: 'Look it up and read it.' },
	{
		role: 'assistant',
		content: null,
		toolCalls: [{ id: 'toolu_1', type: 'function', function: { name: 'read', arguments: '{}' } }],
		source: {
			type: 'model',
			providerId: 'anthropic',
			model: 'claude-sonnet-5',
			chainIndex: 0,
		},
	},
	{ role: 'tool', toolCallId: 'toolu_1', content: 'read it' },
]

const dirs: string[] = []
afterEach(async () => {
	for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** A turn of the real engine over the real driver. */
async function converse(answer: (body: Body, at: number) => object[]) {
	const stand = service(answer)
	const cwd = await mkdtemp(join(tmpdir(), 'namzu-refused-search-'))
	dirs.push(cwd)
	const execute = vi.fn(async () => ({ success: true, output: 'read it' }))
	const read = defineTool({
		name: 'read',
		description: 'Read.',
		inputSchema: MCPReconnectOptionsSchema,
		modelInputSchema: { type: 'object', properties: {}, additionalProperties: false },
		category: 'custom',
		permissions: [],
		readOnly: true,
		destructive: false,
		concurrencySafe: true,
		execute,
	})
	const failures: string[] = []
	const turn = await drainQuery(
		{
			provider: stand.build(),
			toolsets: [toolset('base', [read])],
			agentId: 'search',
			agentName: 'Search',
			messages: [{ role: 'user', content: 'Look it up and read it.' }],
			workingDirectory: cwd,
			turnConfig: {
				model: 'claude-sonnet-5',
				webSearch: { mode: 'live' },
				tokenBudget: 1_000_000,
				timeoutMs: 20_000,
				maxIterations: 6,
			},
			projectId: generateProjectId(),
			sessionId: generateSessionId(),
			topicId: generateTopicId(),
			tenantId: generateTenantId(),
		},
		(event) => {
			if (event.type === 'turn_failed') failures.push(JSON.stringify(event))
		},
	)
	return { ...stand, turn, execute, failures }
}

// A whole turn with a session store on disk (real filesystem I/O): about a second alone, several
// on a loaded runner. A genuine hang is still caught at this bound.
const TURN_MS = 30_000

describe('a waiting search call the service refuses', () => {
	it(
		'is left out of that one request, sent once more, and the turn goes on',
		async () => {
			const { bodies, warnings, turn, execute, failures } = await converse((body, at) => {
				if (waits(body)) throw refusal(400)
				return at === 0 ? both : at === 2 ? reply('tool_use', toolCall(0, 'toolu_2')) : done
			})

			expect(failures).toEqual([])
			expect(turn.status).toBe('completed')
			// The first step, the refused request, the same one without the call, and the step
			// after it, which does not try the waiting call again.
			expect(bodies.map(waits)).toEqual([false, true, false, false])
			expect(bodies[2]?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
			expect(execute).toHaveBeenCalledTimes(2)
			expect(warnings).toEqual([
				'anthropic: a waiting web search was refused, sending once more without it',
			])
		},
		TURN_MS,
	)

	it('is sent the second time before any of the reply has arrived', async () => {
		const chunks: StreamChunk[] = []
		const arrived: number[] = []
		const { build, bodies } = service((body) => {
			arrived.push(chunks.length)
			if (waits(body)) throw refusal(400)
			return done
		})
		const params: ChatCompletionParams = {
			model: 'claude-sonnet-5',
			messages: waiting,
			webSearch: { mode: 'live' },
			cacheKey: 'before-output',
		}
		// The history names the search only through its replay record.
		const asked = await record(params.cacheKey as string)
		for await (const chunk of build().chatStream({ ...params, messages: asked })) chunks.push(chunk)

		expect(bodies.map(waits)).toEqual([true, false])
		expect(arrived).toEqual([0, 0])
		expect(chunks.length).toBeGreaterThan(0)
	})

	it('is remembered for its conversation, by a new driver too, and for no other', async () => {
		const { build, bodies, warnings } = service((body) => {
			if (waits(body)) throw refusal(400)
			return done
		})
		const send = async (cacheKey: string) => {
			const messages = await record(cacheKey)
			const params = { model: 'claude-sonnet-5', webSearch: { mode: 'live' as const }, cacheKey }
			for await (const _ of build().chatStream({ ...params, messages })) {
				// drain
			}
		}
		await send('refused-once')
		await send('refused-once')
		expect(bodies.map(waits)).toEqual([true, false, false])
		await send('another')
		expect(bodies.map(waits)).toEqual([true, false, false, true, false])
		expect(warnings).toHaveLength(2)
	})

	it('is not remembered when the second request is stopped before an answer', async () => {
		const stop = new AbortController()
		const { build, bodies } = service((body) => {
			if (waits(body)) throw refusal(400)
			stop.abort()
			throw new DOMException('This operation was aborted', 'AbortError')
		})
		const messages = await record('stopped')
		const send = (signal?: AbortSignal) =>
			build()
				.chatStream({
					model: 'claude-sonnet-5',
					messages,
					webSearch: { mode: 'live' },
					cacheKey: 'stopped',
					signal,
				})
				[Symbol.asyncIterator]()
				.next()
		await expect(send(stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
		await expect(send()).rejects.toBeDefined()
		// The next turn tries the waiting call again: nothing was proven about it.
		expect(bodies.map(waits)).toEqual([true, false, true, false])
	})

	it.each([
		['a refusal that stays when the call is gone', () => refusal(400), 'bad_request', 2],
		['a prompt too long', () => refusal(400, 'prompt is too long'), 'context_overflow', 1],
		['an overloaded service', () => refusal(529), 'server', 1],
		['a rate limit', () => refusal(429), 'throttle', 1],
		['a refused key', () => refusal(401), 'auth', 1],
	])('fails its old way on %s', async (name, error, kind, sends) => {
		const { build, bodies } = service(() => {
			throw error()
		})
		const messages = await record(name)
		const stream = build().chatStream({
			model: 'claude-sonnet-5',
			messages,
			webSearch: { mode: 'live' },
			cacheKey: name,
		})
		await expect(stream[Symbol.asyncIterator]().next()).rejects.toMatchObject({ kind })
		expect(bodies).toHaveLength(sends)
	})

	it('does not resend a refused request that holds no waiting call', async () => {
		const { build, bodies, warnings } = service(() => {
			throw refusal(400)
		})
		const stream = build().chatStream({
			model: 'claude-sonnet-5',
			messages: [{ role: 'user', content: 'Hello' }],
			webSearch: { mode: 'live' },
		})
		await expect(stream[Symbol.asyncIterator]().next()).rejects.toMatchObject({
			kind: 'bad_request',
		})
		expect(bodies).toHaveLength(1)
		expect(warnings).toEqual([])
	})
})

/** The history of `waiting`, with the replay record the driver makes of such a reply. */
async function record(cacheKey: string): Promise<ChatCompletionParams['messages']> {
	const { build } = service(() => both)
	let replayState: unknown
	for await (const chunk of build().chatStream({
		model: 'claude-sonnet-5',
		messages: waiting.slice(0, 1),
		webSearch: { mode: 'live' },
		cacheKey,
	}))
		replayState = chunk.replayState ?? replayState
	return waiting.map((message) =>
		message.role === 'assistant' && message.source?.type === 'model'
			? { ...message, source: { ...message.source, replayState } }
			: message,
	) as ChatCompletionParams['messages']
}
