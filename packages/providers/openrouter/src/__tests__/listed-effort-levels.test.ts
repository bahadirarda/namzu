/**
 * The levels OpenRouter's `/models` listing names for a model reach the host: in
 * the listing's rows, from the provider by model id, and on the wire.
 *
 * The listing is made up and follows the documented shape of the `reasoning`
 * object. The fetch is a fake; every request it sees is counted.
 */

import type { ChatCompletionParams, ReasoningEffort } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenRouterProvider } from '../client.js'

afterEach(() => {
	vi.unstubAllGlobals()
})

const FLASH = 'acme/flash-1'

const ROWS = [
	{
		id: FLASH,
		reasoning: {
			// Highest first, as the listing sends them.
			supported_efforts: ['max', 'high', 'low', 'none'],
			default_effort: 'high',
			default_enabled: true,
			mandatory: false,
		},
		supported_parameters: ['reasoning', 'reasoning_effort'],
	},
	{
		id: `${FLASH}:batch`,
		reasoning: { supported_efforts: ['high', 'low'], default_effort: 'low' },
	},
	{
		id: 'acme/always-thinks',
		reasoning: { supported_efforts: ['high', 'low', 'none'], mandatory: true },
	},
	{
		id: 'acme/every-level',
		reasoning: { supported_efforts: null, default_effort: 'medium' },
	},
	{
		id: 'acme/off-unless-asked',
		reasoning: {
			supported_efforts: ['high', 'low', 'none'],
			default_effort: 'high',
			default_enabled: false,
		},
	},
	{
		id: 'acme/no-choice',
		reasoning: { mandatory: false, default_enabled: true, supports_max_tokens: true },
		supported_parameters: ['reasoning'],
	},
	{ id: 'acme/plain', supported_parameters: ['temperature'] },
	{ id: 'router/auto', supported_parameters: ['reasoning', 'reasoning_effort'] },
	{ id: 'acme/nothing-stated' },
]

interface Fake {
	chat: Record<string, unknown>[]
	listings: number
}

function fake(listingStatus: () => number = () => 200): Fake {
	const seen: Fake = { chat: [], listings: 0 }
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: unknown, init?: RequestInit) => {
			if (String(url).endsWith('/models')) {
				seen.listings++
				return new Response(
					JSON.stringify({ data: ROWS.map((row) => ({ name: row.id, ...row })) }),
					{ status: listingStatus() },
				)
			}
			seen.chat.push(JSON.parse(String(init?.body)))
			return new Response(
				`data: ${JSON.stringify({
					id: 'gen-1',
					choices: [{ index: 0, delta: { content: 'done' }, finish_reason: 'stop' }],
				})}\n\ndata: [DONE]\n\n`,
				{ headers: { 'Content-Type': 'text/event-stream' } },
			)
		}),
	)
	return seen
}

const provider = () =>
	new OpenRouterProvider({ apiKey: 'k', baseUrl: 'https://example.test/api/v1' })

async function send(p: OpenRouterProvider, effort: ReasoningEffort, model = FLASH): Promise<void> {
	const params: ChatCompletionParams = {
		model,
		messages: [{ role: 'user', content: 'go' }],
		effort,
	}
	for await (const _ of p.chatStream(params)) {
		// drained
	}
}

describe('the listed reasoning levels', () => {
	it('are on the listing rows, lowest first, with the default', async () => {
		fake()
		const rows = await provider().listModels()
		const effort = Object.fromEntries(
			rows.map((row) => [row.id, [row.reasoningEffortLevels, row.reasoningEffortDefault]]),
		)
		expect(effort).toEqual({
			[FLASH]: [['none', 'low', 'high', 'max'], 'high'],
			[`${FLASH}:batch`]: [['low', 'high'], 'low'],
			'acme/always-thinks': [['low', 'high'], undefined],
			'acme/every-level': [['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], 'medium'],
			'acme/off-unless-asked': [['none', 'low', 'high'], 'none'],
			'acme/no-choice': [[], undefined],
			'acme/plain': [[], undefined],
			'router/auto': [undefined, undefined],
			'acme/nothing-stated': [undefined, undefined],
		})
	})

	it('are answered by model id once the list is read, with and without a tag', async () => {
		const seen = fake()
		const p = provider()
		expect(p.reasoningEffortLevelsFor(FLASH)).toBeUndefined()
		expect(p.reasoningEffortDefaultFor(FLASH)).toBeUndefined()

		// The window lookup a turn makes before its first request is the same read.
		await p.resolveContextWindow(FLASH)

		expect(p.reasoningEffortLevelsFor(FLASH)).toEqual(['none', 'low', 'high', 'max'])
		expect(p.reasoningEffortDefaultFor(FLASH)).toBe('high')
		// A tag the listing names has its own levels; one it does not has the model's.
		expect(p.reasoningEffortLevelsFor(`${FLASH}:batch`)).toEqual(['low', 'high'])
		expect(p.reasoningEffortLevelsFor(`${FLASH}:nitro`)).toEqual(['none', 'low', 'high', 'max'])
		expect(p.reasoningEffortDefaultFor(`${FLASH}:nitro`)).toBe('high')
		expect(p.reasoningEffortLevelsFor('acme/unlisted')).toBeUndefined()
		expect(seen.listings).toBe(1)
	})

	it.each([
		['low', 'low'],
		['max', 'max'],
		['none', 'none'],
		['medium', 'low'],
		['xhigh', 'high'],
		['minimal', 'none'],
		['ultra', 'max'],
	] as const)('send %s as %s once the list is read', async (asked, sent) => {
		const seen = fake()
		const p = provider()
		await p.listModels()
		expect(p.reasoningEffortLevelsFor(FLASH)).toContain(sent)
		await send(p, asked)
		expect(seen.chat[0]?.reasoning).toEqual({ effort: sent })
		expect(seen.listings).toBe(1)
	})

	it('raise a level below every listed one to the lowest, so none is not sent', async () => {
		const seen = fake()
		const p = provider()
		await p.listModels()
		await send(p, 'none', 'acme/always-thinks')
		expect(seen.chat[0]?.reasoning).toEqual({ effort: 'low' })
	})

	it('put no listing request in front of a reply at an ordinary level', async () => {
		const seen = fake()
		const p = provider()
		await send(p, 'medium')
		expect(seen.chat[0]?.reasoning).toEqual({ effort: 'medium' })
		expect(seen.listings).toBe(0)
		// With the list read by then, the same request carries the listed level.
		await p.listModels()
		await send(p, 'medium')
		expect(seen.chat[1]?.reasoning).toEqual({ effort: 'low' })
		expect(seen.listings).toBe(1)
	})

	it('are read again after a list that failed once', async () => {
		let status = 500
		fake(() => status)
		const p = provider()
		await expect(p.listModels()).rejects.toThrow('500')
		expect(p.reasoningEffortLevelsFor(FLASH)).toBeUndefined()
		status = 200
		await p.listModels()
		expect(p.reasoningEffortLevelsFor(FLASH)).toEqual(['none', 'low', 'high', 'max'])
	})
})
