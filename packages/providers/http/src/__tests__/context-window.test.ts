import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpProvider, parseListedWindows } from '../client.js'

afterEach(() => vi.unstubAllGlobals())

function listing(data: unknown, status = 200) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(data), { status }))
	vi.stubGlobal('fetch', fetchMock)
	return fetchMock
}

const config = { baseURL: 'http://localhost:9000/v1', apiKey: 'k' }

describe('the context window of a model behind an endpoint', () => {
	it('is what the config states, with no request made', async () => {
		const fetchMock = listing({ data: [] })
		const provider = new HttpProvider({ ...config, contextWindow: 262_144 })
		expect(await provider.resolveContextWindow('any-model')).toBe(262_144)
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('is per model when the config names models, matching with or without a tag', async () => {
		listing({ data: [] })
		const provider = new HttpProvider({
			...config,
			contextWindow: { 'big-model': 1_000_000, 'small-model': 32_000 },
		})
		expect(await provider.resolveContextWindow('big-model')).toBe(1_000_000)
		expect(await provider.resolveContextWindow('small-model:latest')).toBe(32_000)
		expect(await provider.resolveContextWindow('other-model')).toBeUndefined()
	})

	it('is what the endpoint lists for the model, read once with the credential', async () => {
		const fetchMock = listing({
			data: [
				{ id: 'a/b', context_length: 163_840 },
				{ id: 'c', max_model_len: 32_768 },
				{ id: 'no-window' },
			],
		})
		const provider = new HttpProvider(config)
		expect(await provider.resolveContextWindow('a/b')).toBe(163_840)
		expect(await provider.resolveContextWindow('c')).toBe(32_768)
		expect(await provider.resolveContextWindow('no-window')).toBeUndefined()
		expect(fetchMock).toHaveBeenCalledTimes(1)
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe('http://localhost:9000/v1/models')
		expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k')
	})

	it('puts what the config states ahead of what the endpoint lists', async () => {
		listing({ data: [{ id: 'm', context_length: 8_192 }] })
		const provider = new HttpProvider({ ...config, contextWindow: { m: 131_072 } })
		expect(await provider.resolveContextWindow('m')).toBe(131_072)
	})

	it('is not known when the endpoint has no list, and the failure is not remembered', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response('nope', { status: 404 }))
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ data: [{ id: 'm', context_length: 50_000 }] })),
			)
		vi.stubGlobal('fetch', fetchMock)
		const provider = new HttpProvider(config)
		expect(await provider.resolveContextWindow('m')).toBeUndefined()
		expect(await provider.resolveContextWindow('m')).toBe(50_000)
	})

	it('is not known when the request fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new Error('connection refused')
			}),
		)
		expect(await new HttpProvider(config).resolveContextWindow('m')).toBeUndefined()
	})

	it('keeps redirects refused on the list request as on a chat request', async () => {
		const fetchMock = listing({ data: [] })
		await new HttpProvider({ ...config, allowRedirects: false }).resolveContextWindow('m')
		expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].redirect).toBe('error')
	})
})

describe('reading a model list', () => {
	it('knows the names endpoints use and ignores a number that is no window', () => {
		const windows = parseListedWindows({
			data: [
				{ id: 'a', context_window: 128_000 },
				{ id: 'b', max_input_tokens: 200_000 },
				{ id: 'c', top_provider: { context_length: 64_000 } },
				{ id: 'd', meta: { n_ctx_train: 4_096 } },
				{ id: 'e', context_length: 12 },
				{ id: 'f', context_length: '128000' },
				{ context_length: 100_000 },
			],
		})
		expect([...windows]).toEqual([
			['a', 128_000],
			['b', 200_000],
			['c', 64_000],
			['d', 4_096],
		])
	})

	it('reads nothing from a body that is not a list', () => {
		expect(parseListedWindows(null).size).toBe(0)
		expect(parseListedWindows({ data: 'x' }).size).toBe(0)
	})
})
