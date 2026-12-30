/**
 * The `think` levels the server's model information states for a model reach the
 * host, and a chosen level goes out as `think`.
 *
 * The server is a fake fetch; the model information follows the documented shape of
 * `/api/show`.
 */

import type { ChatCompletionParams, ReasoningEffort } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { OllamaProvider } from '../client.js'

const INFO: Record<string, { values: unknown[]; default?: unknown } | undefined> = {
	levelled: { values: [false, 'low', 'high'], default: 'high' },
	'on-off': { values: [true, false], default: false },
	'always-on': { values: ['low', 'high'], default: 'low' },
	plain: { values: [false] },
	silent: undefined,
}

function server() {
	const seen = { chat: [] as Record<string, unknown>[], shows: 0 }
	const fetch = async (url: unknown, init?: RequestInit): Promise<Response> => {
		const path = new URL(String(url)).pathname
		if (path === '/api/tags') {
			return new Response(JSON.stringify({ models: [{ name: 'levelled:latest' }] }))
		}
		const body = JSON.parse(String(init?.body)) as Record<string, unknown>
		if (path === '/api/show') {
			seen.shows++
			const thinking = INFO[body.model as string]
			return new Response(JSON.stringify(thinking ? { thinking } : {}))
		}
		seen.chat.push(body)
		return new Response(
			`${JSON.stringify({ message: { role: 'assistant', content: 'done' }, done: true })}\n`,
		)
	}
	return { seen, fetch }
}

async function send(
	provider: OllamaProvider,
	model: string,
	more: Partial<ChatCompletionParams>,
): Promise<void> {
	for await (const _ of provider.chatStream({
		model,
		messages: [{ role: 'user', content: 'q' }],
		...more,
	})) {
		// drained
	}
}

describe('the think levels of an Ollama model', () => {
	it('come with the configured model in the list', async () => {
		const { seen, fetch } = server()
		const provider = new OllamaProvider({ fetch, model: 'levelled' })
		expect(provider.reasoningEffortLevelsFor('levelled')).toBeUndefined()

		const rows = await provider.listModels()

		expect(rows[0]?.reasoningEffortLevels).toEqual(['none', 'low', 'high'])
		expect(rows[0]?.reasoningEffortDefault).toBe('high')
		expect(provider.reasoningEffortLevelsFor('levelled')).toEqual(['none', 'low', 'high'])
		expect(provider.reasoningEffortDefaultFor('levelled')).toBe('high')
		expect(seen.shows).toBe(1)
	})

	it.each<[string, ReasoningEffort, unknown]>([
		['levelled', 'low', 'low'],
		['levelled', 'medium', 'low'],
		['levelled', 'ultra', 'high'],
		['levelled', 'none', false],
		['on-off', 'high', true],
		['on-off', 'none', false],
		['always-on', 'none', 'low'],
	])('sends %s at %s as think %s', async (model, effort, think) => {
		const { seen, fetch } = server()
		await send(new OllamaProvider({ fetch }), model, { effort })
		expect(seen.chat[0]?.think).toBe(think)
	})

	it('switches thinking off for a side request once the levels are known', async () => {
		const { seen, fetch } = server()
		const provider = new OllamaProvider({ fetch, model: 'on-off' })
		await provider.listModels()
		expect(provider.reasoningEffortDefaultFor('on-off')).toBe('none')
		await send(provider, 'on-off', { thinking: { type: 'disabled' } })
		expect(seen.chat[0]?.think).toBe(false)
	})

	it.each(['plain', 'silent'])('refuses a level for the model %s', async (model) => {
		const { seen, fetch } = server()
		await expect(send(new OllamaProvider({ fetch }), model, { effort: 'high' })).rejects.toThrow(
			/states no thinking levels/,
		)
		expect(seen.chat).toHaveLength(0)
	})

	it('reads nothing for a request that names no level', async () => {
		const { seen, fetch } = server()
		const provider = new OllamaProvider({ fetch })
		await send(provider, 'levelled', {})
		expect(seen.shows).toBe(0)
		expect(seen.chat[0]).not.toHaveProperty('think')
		// The same provider reads it for the request that does.
		await send(provider, 'levelled', { effort: 'high' })
		expect(seen.shows).toBe(1)
		expect(seen.chat[1]?.think).toBe('high')
	})
})
