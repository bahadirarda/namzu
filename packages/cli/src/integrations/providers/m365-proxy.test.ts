import { registerHttp } from '@namzu/http'
import { ProviderRegistry, ProviderRequestError, isProviderRequestError } from '@namzu/sdk'
import type { LLMToolSchema, Message } from '@namzu/sdk'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { makeTempDir } from '../../__fixtures__/temp-dir.js'
import { describeProviderModels } from '../../tui/agent.js'
import { type FakeProxy, startFakeProxy, statusForCode } from './__tests__/m365-fake-server.js'
import { writeStoredApiKey } from './credential-store.js'
import { discoverProviders, findDetected } from './discover.js'
import {
	M365_CONTINUE_REQUEST,
	M365_ERROR_TEXT,
	M365_KEY_TEXT,
	M365_LEAN_TOOL_LIMIT,
	M365_MAX_OUTPUT_TOKENS,
	M365_MESSAGE_ROLLOVER,
	M365_SIGNIN_TEXT,
	M365_STATIC_MODELS,
	conversationWindow,
	leanTools,
	listProxyModels,
	mapProxyError,
	normalizeProxyUrl,
	proxyAnswers,
	resolveProxy,
	shouldRollConversation,
	withM365Profile,
} from './m365-proxy.js'
import { PROVIDER_REGISTRY, VENDOR_NAMES } from './registry.js'

const history = (count: number): Message[] =>
	Array.from({ length: count }, (_, i) =>
		i % 2 === 0
			? ({ role: 'user', content: `u${i}`, timestamp: 0 } as Message)
			: ({ role: 'assistant', content: `a${i}`, timestamp: 0 } as Message),
	)
const open: FakeProxy[] = []
async function proxy(options?: Parameters<typeof startFakeProxy>[0]) {
	const p = await startFakeProxy(options)
	open.push(p)
	return p
}
afterEach(async () => {
	vi.useRealTimers()
	await Promise.all(open.splice(0).map((p) => p.close()))
})

describe('normalizeProxyUrl', () => {
	it('accepts only addresses on this computer and adds /v1', () => {
		expect(normalizeProxyUrl('http://127.0.0.1:4143')).toBe('http://127.0.0.1:4143/v1')
		expect(normalizeProxyUrl('http://localhost:4141/v1/')).toBe('http://localhost:4141/v1')
		expect(normalizeProxyUrl('http://[::1]:4141')).toBe('http://[::1]:4141/v1')
	})
	it('refuses other hosts, credentials, queries and other schemes', () => {
		for (const bad of [
			'http://192.168.1.5:4141',
			'http://example.com',
			'http://user:pw@127.0.0.1:4141',
			'http://127.0.0.1:4141?x=1',
			'ftp://127.0.0.1',
			'',
		])
			expect(normalizeProxyUrl(bad)).toBeNull()
	})
})

describe('resolveProxy', () => {
	it('environment beats settings beats a probe', async () => {
		const fetchSpy = vi.fn()
		const env = { NAMZU_M365_PROXY_URL: 'http://127.0.0.1:5001' }
		expect(
			await resolveProxy({ env, configBaseUrl: 'http://127.0.0.1:5002', fetch: fetchSpy }),
		).toEqual({ kind: 'found', baseUrl: 'http://127.0.0.1:5001/v1', via: 'env' })
		expect(
			await resolveProxy({ env: {}, configBaseUrl: 'http://127.0.0.1:5002', fetch: fetchSpy }),
		).toEqual({ kind: 'found', baseUrl: 'http://127.0.0.1:5002/v1', via: 'config' })
		expect(fetchSpy).not.toHaveBeenCalled()
	})
	it('refuses a configured address outside this computer', async () => {
		const result = await resolveProxy({
			env: { NAMZU_M365_PROXY_URL: 'http://10.0.0.7:4141' },
		})
		expect(result).toMatchObject({ kind: 'refused', via: 'env' })
	})
	it('probes 4141 then 4143 on /health and sends no key', async () => {
		const seen: { url: string; headers: unknown }[] = []
		const fetchFn = (async (url: string, init?: RequestInit) => {
			seen.push({ url, headers: init?.headers })
			return { ok: url.startsWith('http://127.0.0.1:4143') } as Response
		}) as unknown as typeof fetch
		expect(await resolveProxy({ env: {}, fetch: fetchFn })).toEqual({
			kind: 'found',
			baseUrl: 'http://127.0.0.1:4143/v1',
			via: 'probe',
		})
		expect(seen.map((s) => s.url).sort()).toEqual([
			'http://127.0.0.1:4141/health',
			'http://127.0.0.1:4143/health',
		])
		expect(seen.every((s) => s.headers === undefined)).toBe(true)
	})
	it('finds nothing when every probe is refused', async () => {
		const fetchFn = (async () => {
			throw new Error('ECONNREFUSED')
		}) as unknown as typeof fetch
		expect(await resolveProxy({ env: {}, fetch: fetchFn })).toEqual({ kind: 'none' })
	})
	it('bounds a probe that never answers, on a fake clock', async () => {
		vi.useFakeTimers()
		const fetchFn = ((_url: string, init?: RequestInit) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
			})) as unknown as typeof fetch
		const pending = resolveProxy({ env: {}, fetch: fetchFn, probeTimeoutMs: 300 })
		await vi.advanceTimersByTimeAsync(300)
		expect(await pending).toEqual({ kind: 'none' })
	})
	it('treats a real loopback /health 2xx as found and a missing one as not found', async () => {
		const p = await proxy()
		const fetchFn = ((url: string, init?: RequestInit) =>
			globalThis.fetch(
				url.replace(/^http:\/\/127\.0\.0\.1:414[13]/, p.origin),
				init,
			)) as typeof fetch
		expect((await resolveProxy({ env: {}, fetch: fetchFn })).kind).toBe('found')
		const none = await proxy({ noHealth: true })
		const fetchNone = ((url: string, init?: RequestInit) =>
			globalThis.fetch(
				url.replace(/^http:\/\/127\.0\.0\.1:414[13]/, none.origin),
				init,
			)) as typeof fetch
		expect(await resolveProxy({ env: {}, fetch: fetchNone })).toEqual({ kind: 'none' })
	})
})

describe('proxyAnswers', () => {
	it('is true while something answers, with or without /health, and false once it stops', async () => {
		const withHealth = await proxy()
		expect(await proxyAnswers(withHealth.url)).toBe(true)
		const noHealth = await proxy({ noHealth: true, key: 'k' })
		expect(await proxyAnswers(noHealth.url)).toBe(true)
		await withHealth.close()
		expect(await proxyAnswers(withHealth.url)).toBe(false)
	})
})

describe('listProxyModels', () => {
	it('reads the proxy list', async () => {
		const p = await proxy({ models: ['a', 'b'] })
		expect(await listProxyModels(p.url)).toEqual({ models: ['a', 'b'], listed: true })
	})
	it('sends the key as a bearer token', async () => {
		const p = await proxy({ key: 'k1', models: ['a'] })
		expect((await listProxyModels(p.url)).listed).toBe(false)
		expect(await listProxyModels(p.url, { key: 'k1' })).toEqual({ models: ['a'], listed: true })
	})
	it('says what is wrong on a 401: its key, or its Microsoft sign-in', async () => {
		const wrongKey = await proxy({ key: 'k1' })
		expect(await listProxyModels(wrongKey.url, { key: 'nope' })).toEqual({
			models: M365_STATIC_MODELS,
			listed: false,
			problem: 'key',
		})
		const signedOut = await proxy({ modelsAuthError: 'authentication_required' })
		expect((await listProxyModels(signedOut.url)).problem).toBe('sign-in')
	})
	it('falls back to the short built-in list', async () => {
		const p = await proxy({ models: null })
		expect(await listProxyModels(p.url)).toEqual({ models: M365_STATIC_MODELS, listed: false })
	})
})

describe('lean tools', () => {
	const tool = (name: string): LLMToolSchema => ({
		type: 'function',
		function: { name, description: name, parameters: {} },
	})
	it('keeps the shell, reading, searching and editing tools within the limit', () => {
		const many = [
			'zeta',
			'mcp__a__b',
			'write',
			'edit',
			'grep',
			'read',
			'bash',
			'glob',
			'x',
			'y',
			'z',
		]
		const kept = leanTools(many.map(tool)).map((t) => t.function.name)
		expect(kept).toHaveLength(M365_LEAN_TOOL_LIMIT)
		expect(kept).toEqual(['bash', 'read', 'grep', 'glob', 'edit', 'write', 'zeta', 'mcp__a__b'])
	})
	it('leaves a short toolset alone', () => {
		expect(leanTools([tool('a'), tool('b')])).toHaveLength(2)
	})
})

describe('error mapping', () => {
	it.each(Object.keys(M365_ERROR_TEXT))('maps %s to plain words and marks it final', (code) => {
		const mapped = mapProxyError(
			new ProviderRequestError({
				kind: 'bad_request',
				providerId: 'http',
				providerCode: code,
				status: 422,
			}),
		) as ProviderRequestError
		expect(mapped.detail).toBe(M365_ERROR_TEXT[code])
		expect(mapped.shouldRetry).toBe(false)
		expect(mapped.providerCode).toBe(code)
	})
	it('passes other errors through', () => {
		const error = new Error('boom')
		expect(mapProxyError(error)).toBe(error)
	})
	it('rolls a conversation over before the service limit', () => {
		expect(shouldRollConversation(549)).toBe(false)
		expect(shouldRollConversation(550)).toBe(true)
	})
})

describe('the provider through a fake proxy', () => {
	beforeAll(() => {
		try {
			registerHttp()
		} catch {
			// already registered
		}
	})
	function build(p: FakeProxy, key?: string, lean = true) {
		const { provider } = ProviderRegistry.create({
			type: 'http',
			baseURL: p.url,
			dialect: 'openai',
			allowRedirects: false,
			streamUsage: false,
			contextWindow: 200_000,
			...(key ? { apiKey: key } : {}),
			model: 'm365-copilot',
		})
		return withM365Profile(provider, { leanTools: lean })
	}
	async function drain(iter: AsyncIterable<{ delta?: { content?: string } }>) {
		let text = ''
		for await (const chunk of iter) text += chunk.delta?.content ?? ''
		return text
	}
	const user = [{ role: 'user' as const, content: 'hi' }]

	it('streams plain chat, caps the output and sends no usage option', async () => {
		const p = await proxy()
		const text = await drain(
			build(p).chatStream({ model: 'm365-copilot', messages: user, maxTokens: 99_999 }),
		)
		expect(text).toBe('Hello from the fake proxy')
		expect(p.chatBodies[0]).toMatchObject({ max_tokens: M365_MAX_OUTPUT_TOKENS })
		expect(p.chatBodies[0]).not.toHaveProperty('stream_options')
	})
	it('offers at most eight tools, one call at a time, and round-trips one tool call', async () => {
		const p = await proxy({ toolCall: { name: 'bash', args: '{"command":"ls"}' } })
		const tools: LLMToolSchema[] = Array.from({ length: 12 }, (_, i) => ({
			type: 'function',
			function: {
				name: i === 11 ? 'bash' : `t${i}`,
				description: 'd',
				parameters: { type: 'object' },
			},
		}))
		const calls: string[] = []
		for await (const chunk of build(p).chatStream({
			model: 'm365-copilot',
			messages: user,
			tools,
		})) {
			for (const c of chunk.delta?.toolCalls ?? [])
				if (c.function?.name) calls.push(c.function.name)
		}
		expect(calls).toEqual(['bash'])
		const sent = (p.chatBodies[0]?.tools as { function: { name: string } }[]).map(
			(t) => t.function.name,
		)
		expect(sent).toHaveLength(8)
		expect(sent[0]).toBe('bash')
		expect(p.chatBodies[0]?.parallel_tool_calls).toBe(false)
	})
	it('sends every tool when the short toolset is switched off', async () => {
		const p = await proxy()
		const tools: LLMToolSchema[] = Array.from({ length: 12 }, (_, i) => ({
			type: 'function',
			function: { name: `t${i}`, description: 'd', parameters: { type: 'object' } },
		}))
		await drain(
			build(p, undefined, false).chatStream({ model: 'm365-copilot', messages: user, tools }),
		)
		expect(p.chatBodies[0]?.tools).toHaveLength(12)
	})
	it.each(Object.keys(M365_ERROR_TEXT))(
		'maps %s, makes one request and says not to retry',
		async (code) => {
			const p = await proxy({ errorCode: code })
			const error = await drain(
				build(p).chatStream({ model: 'm365-copilot', messages: user }),
			).catch((e: unknown) => e)
			expect(isProviderRequestError(error)).toBe(true)
			const e = error as { detail?: string; shouldRetry?: boolean; providerCode?: string }
			expect(e.providerCode).toBe(code)
			expect(e.detail).toBe(M365_ERROR_TEXT[code])
			expect(e.shouldRetry).toBe(false)
			expect(p.chatBodies).toHaveLength(1)
			expect((error as { status?: number }).status).toBe(statusForCode(code))
		},
	)
	it('says to sign in again in the proxy, not to paste a key, when its sign-in ran out', async () => {
		const p = await proxy({ authError: 'authentication_required' })
		const error = (await drain(
			build(p).chatStream({ model: 'm365-copilot', messages: user }),
		).catch((e: unknown) => e)) as { detail?: string; shouldRetry?: boolean }
		expect(error.detail).toBe(M365_SIGNIN_TEXT)
		expect(error.shouldRetry).toBe(false)
	})
	it('says what to do on a missing key, and sends the key when there is one', async () => {
		const p = await proxy({ key: 'secret-key' })
		const error = (await drain(
			build(p).chatStream({ model: 'm365-copilot', messages: user }),
		).catch((e: unknown) => e)) as { detail?: string; shouldRetry?: boolean }
		expect(error.detail).toBe(M365_KEY_TEXT)
		expect(error.shouldRetry).toBe(false)
		await drain(build(p, 'secret-key').chatStream({ model: 'm365-copilot', messages: user }))
		expect(p.chatAuth).toEqual(['Bearer secret-key'])
	})
	it('sends only the window upstream while Namzu keeps its whole history', async () => {
		const p = await proxy()
		const messages = history(560)
		await (async () => {
			for await (const _ of build(p).chatStream({ model: 'm365-copilot', messages })) void _
		})()
		expect((p.chatBodies[0]?.messages as unknown[]).length).toBeLessThan(M365_MESSAGE_ROLLOVER)
		expect(messages).toHaveLength(560)
	})
	it('continues a reply cut at the length cap once, with a short request', async () => {
		const p = await proxy({ cutOnce: true })
		const chunks: { delta?: { content?: string }; finishReason?: string }[] = []
		for await (const chunk of build(p).chatStream({ model: 'm365-copilot', messages: user }))
			chunks.push(chunk)
		expect(chunks.map((c) => c.delta?.content ?? '').join('')).toBe('Hello from the fake proxy')
		expect(chunks.filter((c) => c.finishReason).map((c) => c.finishReason)).toEqual(['stop'])
		expect(p.chatBodies).toHaveLength(2)
		const second = p.chatBodies[1]?.messages as { role: string; content: string }[]
		expect(second.slice(-2).map((m) => [m.role, m.content])).toEqual([
			['assistant', 'Hello from'],
			['user', M365_CONTINUE_REQUEST],
		])
	})
})

describe('the conversation window', () => {
	it('sends everything below the limit', () => {
		expect(conversationWindow(history(549))).toHaveLength(549)
	})
	it('moves to a fresh window at a user message, and the same list gives the same window', () => {
		const messages = history(560)
		const window = conversationWindow(messages)
		expect(window.length).toBeLessThan(M365_MESSAGE_ROLLOVER)
		expect(window[0]?.role).toBe('user')
		expect(conversationWindow(messages)).toEqual(window)
		// Grows with the conversation: the window start stays put until the next roll.
		expect(conversationWindow(history(562))[0]).toEqual(window[0])
		expect(conversationWindow(history(562))).toHaveLength(window.length + 2)
	})
	it('keeps leading system messages', () => {
		const system = { role: 'system', content: 's', timestamp: 0 } as Message
		const window = conversationWindow([system, ...history(600)])
		expect(window[0]).toBe(system)
		expect(window[1]?.role).toBe('user')
	})
})

describe('registry and discovery', () => {
	it('is a built-in row in its own vendor, built by the http driver', () => {
		const entry = PROVIDER_REGISTRY.m365copilot
		expect(VENDOR_NAMES.m365copilot).toBe('Microsoft 365 Copilot (local proxy)')
		expect(entry).toMatchObject({
			vendor: 'm365copilot',
			constructible: true,
			requiresApiKey: false,
			driverPackage: '@namzu/http',
		})
		expect(entry.envVars).toEqual([])
	})
	it('is found from the environment address, with a stored key riding along', async () => {
		const home = makeTempDir('namzu-m365-')
		writeStoredApiKey('m365copilot', 'proxy-key', home)
		const found = findDetected(
			await discoverProviders({
				skipProbes: true,
				skipKeychain: true,
				home,
				env: { NAMZU_M365_PROXY_URL: 'http://127.0.0.1:4143' },
			}),
			'm365copilot',
		)
		expect(found).toMatchObject({
			baseUrl: 'http://127.0.0.1:4143/v1',
			apiKey: 'proxy-key',
			source: { kind: 'probe' },
		})
	})
	it('is not found from a key alone, nor from a refused address', async () => {
		const home = makeTempDir('namzu-m365-')
		writeStoredApiKey('m365copilot', 'proxy-key', home)
		const list = await discoverProviders({ skipProbes: true, skipKeychain: true, home, env: {} })
		expect(findDetected(list, 'm365copilot')).toBeNull()
		const refused = await discoverProviders({
			skipProbes: true,
			skipKeychain: true,
			home: makeTempDir('namzu-m365-'),
			env: { NAMZU_M365_PROXY_URL: 'http://10.1.1.1:4141' },
		})
		expect(findDetected(refused, 'm365copilot')).toBeNull()
	})
	it('lists the proxy models for the row, sending its key, and says what to do on a 401', async () => {
		const p = await proxy({ key: 'k1', models: ['m-a', 'm-b'] })
		const home = makeTempDir('namzu-m365-')
		const detect = async (key?: string) => {
			if (key) writeStoredApiKey('m365copilot', key, home)
			const found = findDetected(
				await discoverProviders({
					skipProbes: true,
					skipKeychain: true,
					home,
					env: { NAMZU_M365_PROXY_URL: p.origin },
				}),
				'm365copilot',
			)
			if (!found) throw new Error('not found')
			return found
		}
		expect(await describeProviderModels('m365copilot', await detect())).toMatchObject({
			kind: 'failed',
			reason: M365_KEY_TEXT,
			cause: 'rejected',
		})
		expect(await describeProviderModels('m365copilot', await detect('k1'))).toEqual({
			kind: 'ok',
			models: [
				{ id: 'm-a', name: 'm-a' },
				{ id: 'm-b', name: 'm-b' },
			],
		})
	})
})
