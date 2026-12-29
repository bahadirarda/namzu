/**
 * A reply kept without the list of its sources still names them to whoever is not given its
 * citations: another model, another member of a chain, a service or a model that summarises it.
 */

import { describe, expect, it } from 'vitest'

import { renderTranscript } from '../../compaction/model-summary.js'
import { requestServerCompaction } from '../../compaction/server.js'
import { RequestRepair } from '../../runtime/query/iteration/request-repair.js'
import { createAssistantMessage, createUserMessage } from '../../types/message/index.js'
import type { AssistantMessage, Message } from '../../types/message/index.js'
import type { ChatCompletionParams, LLMProvider, StreamChunk } from '../../types/provider/index.js'
import { withProviderFallback } from '../fallback.js'

const PAGE = 'https://example.org/park'
const WROTE = { providerId: 'first', model: 'm1', chainIndex: 0 }

const reply: AssistantMessage = {
	...createAssistantMessage('It opens at nine.'),
	source: { type: 'model', ...WROTE },
	citations: [
		{
			citedText: 'The park opens at nine.',
			documentIndex: 0,
			sourceKind: 'web',
			url: PAGE,
			location: { kind: 'web' },
		},
	],
}
const history: Message[] = [createUserMessage('when?'), reply, createUserMessage('open it')]
const NAMED = `It opens at nine.\n\nSources:\n- ${PAGE}`

function provider(id: string, fails = false) {
	const requests: ChatCompletionParams[] = []
	const fake: LLMProvider = {
		id,
		name: id,
		async *chatStream(params): AsyncIterable<StreamChunk> {
			requests.push(params)
			if (fails) throw Object.assign(new Error('HTTP 503'), { status: 503 })
			yield { id: 'a', delta: { content: 'ok' }, finishReason: 'stop' }
		},
	}
	return { fake, requests }
}

async function drain(stream: AsyncIterable<StreamChunk>): Promise<void> {
	for await (const _ of stream) {
		// drained
	}
}

const said = (request: ChatCompletionParams | undefined) =>
	request?.messages.find((message) => message.role === 'assistant')?.content

describe('the addresses a reply cites, in a request', () => {
	it.each([
		['another model', { ...WROTE, model: 'm2' }, NAMED],
		['another provider', { ...WROTE, providerId: 'second' }, NAMED],
		['another member of a chain', { ...WROTE, chainIndex: 1 }, NAMED],
		['the route that wrote it, which sends it back as it was', WROTE, reply.content],
	])('for %s', async (_name, route, content) => {
		const { fake, requests } = provider(route.providerId)
		await drain(
			new RequestRepair().stream(fake, {
				model: route.model,
				providerRoute: route,
				messages: history,
			}),
		)
		expect(said(requests[0])).toBe(content)
		expect(reply.content).toBe('It opens at nine.')
	})

	it('for the member a chain falls over to within one request', async () => {
		const first = provider('first', true)
		const second = provider('second')
		const chain = withProviderFallback([{ provider: first.fake }, { provider: second.fake }])
		await drain(chain.chatStream({ model: 'm1', providerRoute: WROTE, messages: history }))
		expect(said(first.requests[0])).toBe(reply.content)
		expect(said(second.requests[0])).toBe(NAMED)
	})

	it('for a service asked to compact the history with another model', async () => {
		const { fake, requests } = provider('first')
		await requestServerCompaction(fake, { model: 'm2', messages: history }, () => {})
		expect(said(requests[0])).toBe(NAMED)
	})

	it('for the model that writes the summary', () => {
		expect(renderTranscript(history, { toolResultChars: 100 })).toContain(`[assistant]: ${NAMED}`)
	})
})
