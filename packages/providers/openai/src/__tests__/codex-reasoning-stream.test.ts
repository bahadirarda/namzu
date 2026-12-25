import type { ChatCompletionParams, StreamChunk } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'

import { CodexProvider } from '../codex.js'
import type { CodexConfig } from '../types.js'

const completed = { type: 'response.completed', response: { id: 'r', output: [], usage: {} } }

/** A subscription provider whose listing and responses the test plays. */
function rig(accountId: string, config: Partial<CodexConfig> = {}) {
	const provider = new CodexProvider({ accessToken: 'fixture', accountId, ...config })
	const get = vi.fn()
	const create = vi.fn(async (_body: Record<string, unknown>) =>
		(async function* () {
			yield completed
		})(),
	)
	;(provider as unknown as { client: unknown }).client = { get, responses: { create } }
	return { provider, get, create }
}

async function collect(provider: CodexProvider, params: Partial<ChatCompletionParams> = {}) {
	const chunks: StreamChunk[] = []
	for await (const chunk of provider.chatStream({
		model: 'summarising',
		messages: [{ role: 'user', content: 'hi' }],
		...params,
	} as ChatCompletionParams)) {
		chunks.push(chunk)
	}
	return chunks
}

describe('a reasoning summary asked for by default', () => {
	it('is asked only of a model whose listing entry takes one', async () => {
		const { provider, get, create } = rig('summary-default', { reasoningSummary: 'auto' })
		const sent = () => create.mock.calls.at(-1)?.[0].reasoning
		// Nothing is known of the model until a listing has answered.
		await collect(provider)
		expect(sent()).toBeUndefined()

		get.mockResolvedValue({
			models: [{ slug: 'summarising' }, { slug: 'terse', default_reasoning_summary: 'none' }],
		})
		await provider.listModels()

		await collect(provider)
		expect(sent()).toEqual({ summary: 'auto' })
		await collect(provider, { model: 'terse' })
		expect(sent()).toBeUndefined()
		// The same account's listing changes nothing for a host that did not opt in.
		const unasked = rig('summary-default')
		await collect(unasked.provider)
		expect(unasked.create.mock.calls[0]?.[0].reasoning).toBeUndefined()
	})
})

describe('a reasoning summary in the stream', () => {
	it('shows each part once, a blank line apart, under one block that closes once', async () => {
		const { provider, create } = rig('summary-parts')
		const at = { output_index: 0, item_id: 'rs' }
		const item = { type: 'reasoning', id: 'rs', summary: [] }
		create.mockImplementationOnce(
			async () =>
				(async function* () {
					yield { type: 'response.output_item.added', output_index: 0, item }
					yield {
						type: 'response.reasoning_summary_text.delta',
						...at,
						summary_index: 0,
						delta: 'Look',
					}
					// The closing event carries what no delta did.
					yield {
						type: 'response.reasoning_summary_text.done',
						...at,
						summary_index: 0,
						text: 'Looking.',
					}
					yield {
						type: 'response.reasoning_summary_text.delta',
						...at,
						summary_index: 1,
						delta: 'Then act.',
					}
					yield {
						type: 'response.reasoning_summary_text.done',
						...at,
						summary_index: 1,
						text: 'Then act.',
					}
					yield { type: 'response.output_item.done', output_index: 0, item }
					yield completed
				})() as never,
		)

		const reasoning = (await collect(provider)).flatMap((chunk) => chunk.delta.reasoning ?? [])
		expect(reasoning.filter((r) => r.text).map((r) => r.text)).toEqual([
			'Look',
			'ing.',
			'\n\nThen act.',
		])
		expect(reasoning.filter((r) => r.done)).toHaveLength(1)
		expect(reasoning.at(-1)?.done).toBe(true)
	})

	it('ends the reply at its closing event, though the connection stays open', async () => {
		const { provider, create } = rig('closing-event')
		create.mockImplementationOnce(
			async () =>
				(async function* () {
					yield completed
					// A connection nobody closes; the test's own timeout reports a wait for it.
					await new Promise(() => {})
				})() as never,
		)

		expect((await collect(provider)).at(-1)?.finishReason).toBe('stop')
	})
})
