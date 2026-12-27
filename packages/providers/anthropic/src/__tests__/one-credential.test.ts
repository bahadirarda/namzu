/**
 * The client sends the one credential it was built with. The vendor client fills the other header
 * from the environment unless told not to, which sends a second secret to the same address.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import { AnthropicProvider } from '../client.js'

afterEach(() => vi.unstubAllEnvs())

async function headersSentBy(config: ConstructorParameters<typeof AnthropicProvider>[0]) {
	const sent: Headers[] = []
	const fetch: typeof globalThis.fetch = async (_input, init) => {
		sent.push(new Headers(init?.headers))
		return new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } })
	}
	vi.stubGlobal('fetch', fetch)
	try {
		await new AnthropicProvider(config).probeCredential().catch(() => undefined)
	} finally {
		vi.unstubAllGlobals()
	}
	return [sent[0]?.get('x-api-key'), sent[0]?.get('authorization')]
}

describe('one credential', () => {
	it('adds no token from the environment to a key', async () => {
		vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'environment-token')
		expect(await headersSentBy({ apiKey: 'given-key' })).toEqual(['given-key', null])
	})

	it('adds no key from the environment to a token', async () => {
		vi.stubEnv('ANTHROPIC_API_KEY', 'environment-key')
		expect(await headersSentBy({ authToken: 'given-token' })).toEqual([null, 'Bearer given-token'])
	})
})
