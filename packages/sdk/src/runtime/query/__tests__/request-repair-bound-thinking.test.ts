/**
 * A service that ties kept thinking to what came before it refuses a request whose system
 * prompt, tools or earlier messages changed since that thinking was produced.
 */

import { describe, expect, it } from 'vitest'

import { ProviderRequestError } from '../../../provider/errors.js'
import {
	createAssistantMessage,
	createToolMessage,
	createUserMessage,
} from '../../../types/message/index.js'
import type { Message } from '../../../types/message/index.js'
import type {
	ChatCompletionParams,
	LLMProvider,
	StreamChunk,
} from '../../../types/provider/index.js'
import { RequestRepair } from '../iteration/request-repair.js'

/**
 * The service's documented 400 (type `invalid_request_error`), word for word. The sentence about
 * the header is added when the request did not send it.
 */
const BOUND_THINKING_REFUSAL =
	'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block". That setting requires the `thinking-binding-controls-2026-08-01` value in the `anthropic-beta` header.'

const USAGE = {
	promptTokens: 0,
	completionTokens: 0,
	totalTokens: 0,
	cachedTokens: 0,
	cacheWriteTokens: 0,
}

/** A service that refuses every request holding thinking whose signature `stale` names. */
function service(stale: (signature: string) => boolean) {
	const requests: ChatCompletionParams[] = []
	const provider: LLMProvider = {
		id: 'fake',
		name: 'Fake',
		async *chatStream(params): AsyncIterable<StreamChunk> {
			requests.push(params)
			if (signaturesIn(params).some(stale))
				throw new ProviderRequestError({
					kind: 'bad_request',
					providerId: 'fake',
					status: 400,
					detail: BOUND_THINKING_REFUSAL,
				})
			yield { id: 'a', delta: { content: 'ok' } }
			yield { id: 'a', delta: {}, finishReason: 'stop', usage: USAGE }
		},
	}
	return { provider, requests }
}

const signaturesIn = (params: ChatCompletionParams): string[] =>
	params.messages.flatMap((m) =>
		m.role === 'assistant' ? (m.reasoning ?? []).map((block) => block.signature ?? '') : [],
	)

const step = (id: string): Message[] => [
	createAssistantMessage(
		`looking ${id}`,
		[{ id, type: 'function', function: { name: 'read', arguments: '{}' } }],
		[{ type: 'thinking', text: '', signature: id }],
	),
	createToolMessage(`result ${id}`, id),
]

const request = (messages: Message[]): ChatCompletionParams => ({
	model: 'm1',
	messages,
	thinking: { type: 'adaptive', display: 'summarized' },
})

async function drain(stream: AsyncIterable<StreamChunk>): Promise<void> {
	for await (const _ of stream) {
		// drained
	}
}

describe('thinking bound to a conversation that has since changed', () => {
	const earlier = (): Message[] => [createUserMessage('go'), ...step('old')]

	it('is sent again once without that thinking, with nothing else lost', async () => {
		const { provider, requests } = service((signature) => signature === 'old')
		const history = [...earlier(), createUserMessage('and now')]
		await drain(new RequestRepair().stream(provider, request(history)))

		expect(requests).toHaveLength(2)
		expect(signaturesIn(requests[1] as ChatCompletionParams)).toEqual([])
		// The thinking setting, and what the person sees of it, is as it was.
		expect(requests[1]?.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
		expect(requests[1]?.messages.map((m) => [m.role, m.content])).toEqual(
			history.map((m) => [m.role, m.content]),
		)
		expect(requests[1]?.messages[1]).toMatchObject({ toolCalls: [{ id: 'old' }] })
		// Stored history is untouched.
		expect((history[1] as { reasoning?: unknown }).reasoning).toBeDefined()
	})

	it('keeps the thinking produced since, through the turn whose tool calls are open', async () => {
		const { provider, requests } = service((signature) => signature === 'old')
		const repair = new RequestRepair()
		const history = [...earlier(), createUserMessage('and now')]
		await drain(repair.stream(provider, request(history)))
		await drain(repair.stream(provider, request([...history, ...step('new')])))

		// No refusal the second time, and only the old block stays out.
		expect(requests).toHaveLength(3)
		expect(signaturesIn(requests[2] as ChatCompletionParams)).toEqual(['new'])
	})

	it('drops all of it for the rest of the run once the new thinking is refused too', async () => {
		// Something moves on every request, so no thinking survives the next one.
		const refused = new Set(['old'])
		const { provider, requests } = service((signature) => refused.has(signature))
		const repair = new RequestRepair()
		const history = [...earlier(), createUserMessage('and now')]
		await drain(repair.stream(provider, request(history)))
		refused.add('new')
		await drain(repair.stream(provider, request([...history, ...step('new')])))
		expect(requests).toHaveLength(4)
		await drain(repair.stream(provider, request([...history, ...step('new'), ...step('later')])))

		// The third step goes out without thinking on the first try.
		expect(requests).toHaveLength(5)
		expect(signaturesIn(requests[4] as ChatCompletionParams)).toEqual([])
		expect(requests[4]?.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
	})
})
