/**
 * The vendor's model catalogue is asked with the person's API key, at another address than the
 * one requests go to. It may be asked only when those requests go to OpenAI's own API: a key that
 * belongs to a gateway must never leave for anywhere else.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import { OpenAIProvider } from '../index.js'
import { isNewerOpenAIModel } from '../newer-model.js'

const NEWER = 'gpt-6.9-sol'

interface Seen {
	readonly url: URL
	readonly headers: Headers
}

/** Every request is answered here; nothing reaches the network. */
function serve(row: Record<string, unknown> = { slug: NEWER, context_window: 500_000 }) {
	const seen: Seen[] = []
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (input, init) => {
			const url = new URL(String(input instanceof Request ? input.url : input))
			seen.push({ url, headers: new Headers(init?.headers) })
			const body =
				url.hostname === 'chatgpt.com'
					? { models: [row] }
					: { object: 'list', data: [{ id: NEWER, object: 'model' }] }
			return new Response(JSON.stringify(body), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			})
		}),
	)
	return seen
}

const elsewhere = (seen: readonly Seen[]) => seen.filter((r) => r.url.hostname === 'chatgpt.com')

afterEach(() => {
	vi.unstubAllGlobals()
	vi.unstubAllEnvs()
})

describe('where the key goes for a model this build does not know', () => {
	it.each([
		['a gateway', 'https://gateway.example.com/v1'],
		['another port of the vendor’s host', 'https://api.openai.com:8443/v1'],
		['the vendor’s host without TLS', 'http://api.openai.com/v1'],
	])('asks no catalogue when requests go to %s', async (_name, baseURL) => {
		const seen = serve()
		const provider = new OpenAIProvider({ apiKey: `fixture-${baseURL}`, baseURL })
		await provider.listModels()
		await provider.resolveContextWindow(NEWER)
		await provider.resolveAutoCompactLimit(NEWER)
		expect(provider.speedTiersFor(NEWER)).toBeUndefined()
		expect(seen.length).toBeGreaterThan(0)
		expect(elsewhere(seen)).toEqual([])
	})

	it('asks no catalogue when an empty address leaves the environment to name a gateway', async () => {
		vi.stubEnv('OPENAI_BASE_URL', 'https://gateway.example.com/v1')
		const seen = serve()
		const provider = new OpenAIProvider({ apiKey: 'fixture-env-gateway', baseURL: '' })
		await provider.listModels()
		await provider.resolveContextWindow(NEWER)
		expect(elsewhere(seen)).toEqual([])
	})

	it('asks it for the vendor’s own API, with the organization and project the requests carry', async () => {
		vi.stubEnv('OPENAI_BASE_URL', undefined)
		vi.stubEnv('OPENAI_ORG_ID', 'org-fixture')
		vi.stubEnv('OPENAI_PROJECT_ID', 'proj-fixture')
		const seen = serve()
		const provider = new OpenAIProvider({ apiKey: 'fixture-first-party' })
		// The share of the window the catalogue means to be used, by the rule its rows are read with.
		await expect(provider.resolveContextWindow(NEWER)).resolves.toBe(475_000)
		const [asked] = elsewhere(seen)
		expect(asked?.headers.get('openai-organization')).toBe('org-fixture')
		expect(asked?.headers.get('openai-project')).toBe('proj-fixture')
	})

	it('asks nothing for a model this build knows', async () => {
		vi.stubEnv('OPENAI_BASE_URL', undefined)
		const seen = serve()
		const provider = new OpenAIProvider({ apiKey: 'fixture-known-model' })
		await expect(provider.resolveContextWindow('gpt-5.5')).resolves.toBeUndefined()
		expect(seen).toEqual([])
	})

	it('reads a row that says nothing about speed as not known, never as no fast mode', async () => {
		vi.stubEnv('OPENAI_BASE_URL', undefined)
		serve({ slug: NEWER, context_window: 500_000 })
		const silent = new OpenAIProvider({ apiKey: 'fixture-silent-row' })
		await silent.resolveContextWindow(NEWER)
		expect(silent.speedTiersFor(NEWER)).toBeUndefined()

		serve({ slug: NEWER, service_tiers: [] })
		const none = new OpenAIProvider({ apiKey: 'fixture-stated-row' })
		await none.resolveContextWindow(NEWER)
		expect(none.speedTiersFor(NEWER)).toEqual([])
	})
})

describe('which models count as newer than this build', () => {
	it('compares versions as whole numbers and keeps a dated snapshot its model', () => {
		expect(isNewerOpenAIModel('gpt-5.7')).toBe(true)
		expect(isNewerOpenAIModel('gpt-5.10')).toBe(true)
		expect(isNewerOpenAIModel(NEWER)).toBe(true)
		expect(isNewerOpenAIModel('gpt-5.5')).toBe(false)
		expect(isNewerOpenAIModel('gpt-5.5-2026-03-05')).toBe(false)
		expect(isNewerOpenAIModel('a-gateway-model')).toBe(false)
	})
})
