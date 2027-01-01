/**
 * Claude Opus 5.6 and Sonnet 5.6: what the driver offers and refuses for them, and how a stream
 * that ends because the reply could not be made to match the requested schema is reported.
 */

import {
	type ChatCompletionParams,
	ProviderRequestError,
	type StreamChunk,
	lookupContextWindow,
	resolveModelPricing,
} from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { AnthropicProvider, OFFLINE_MODEL_CATALOGUE } from '../client.js'
import { supportsFastMode } from '../fast-mode.js'
import { resolveThinkingCapability } from '../thinking-capability.js'
import { acceptsForcedToolChoice } from '../tool-choice.js'

describe.each([
	['claude-opus-5-6', 4, 20],
	['claude-sonnet-5-6', 2, 10],
])('%s', (model, input, output) => {
	it('is offered offline with a price and its window', () => {
		expect(OFFLINE_MODEL_CATALOGUE.find((row) => row.id === model)).toMatchObject({
			contextWindow: 1_000_000,
			maxOutputTokens: 128_000,
			inputPrice: input,
			outputPrice: output,
		})
		expect(resolveModelPricing('anthropic', model)).toMatchObject({
			inputCostPer1M: input,
			outputCostPer1M: output,
		})
		expect(resolveModelPricing('anthropic', model)?.fastMultiplier).toBeUndefined()
		expect(lookupContextWindow(model)).toBe(1_000_000)
	})

	it('cannot stop thinking, has no fast mode and takes no forced tool choice', () => {
		expect(resolveThinkingCapability(model).canDisable).toBe(false)
		expect(supportsFastMode(model)).toBe(false)
		expect(acceptsForcedToolChoice(model)).toBe(false)
	})
})

describe('a stream that ends in schema_enforcement_failed', () => {
	it('reports what was spent, then fails without saying the reply finished', async () => {
		const create = vi.fn(async () =>
			(async function* () {
				yield {
					type: 'message_start',
					message: { id: 'msg_1', usage: { input_tokens: 100, output_tokens: 1 } },
				}
				yield {
					type: 'content_block_start',
					index: 0,
					content_block: { type: 'text', text: '' },
				}
				yield {
					type: 'content_block_delta',
					index: 0,
					delta: { type: 'text_delta', text: '{"answer":' },
				}
				yield { type: 'content_block_stop', index: 0 }
				yield {
					type: 'message_delta',
					delta: { stop_reason: 'schema_enforcement_failed', stop_details: null },
					usage: { input_tokens: 100, output_tokens: 40 },
				}
				yield { type: 'message_stop' }
			})(),
		)
		const provider = new AnthropicProvider({ apiKey: 'test-key' })
		;(provider as unknown as { client: { messages: { create: unknown } } }).client = {
			messages: { create },
		}
		const chunks: StreamChunk[] = []

		const failure = await (async () => {
			for await (const chunk of provider.chatStream({
				model: 'claude-opus-5-6',
				messages: [{ role: 'user', content: 'q' }],
			} as ChatCompletionParams))
				chunks.push(chunk)
		})().then(
			() => undefined,
			(error: unknown) => error,
		)

		expect(failure).toBeInstanceOf(ProviderRequestError)
		expect(failure).toMatchObject({
			providerCode: 'schema_enforcement_failed',
			shouldRetry: false,
		})
		expect(chunks.filter((chunk) => chunk.usage).at(-1)?.usage).toMatchObject({
			completionTokens: 40,
		})
		expect(chunks.some((chunk) => chunk.finishReason !== undefined)).toBe(false)
		expect(create).toHaveBeenCalledOnce()
	})
})
