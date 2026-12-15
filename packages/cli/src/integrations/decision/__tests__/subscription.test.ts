import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { writeStoredCodexCredential } from '../../providers/credential-store.js'
import {
	SubscriptionRouteOffError,
	type SubscriptionTransport,
	chooseSubscriptionRoute,
	createSubscriptionRoute,
	rankSmallModels,
	signedInDecisionSubscriptions,
	subscriptionPausedLine,
} from '../subscription.js'

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) removeTempDir(root)
})

function request(overrides: Partial<{ signal: AbortSignal }> = {}) {
	return {
		system: 's',
		user: 'u',
		schema: {},
		maxTokens: 32,
		signal: overrides.signal ?? new AbortController().signal,
	}
}

function fakeTransport(options: {
	models?: { id: string }[]
	run?: (model: string) => string | Error
}) {
	const calls = { list: 0, run: [] as string[], tokens: [] as string[] }
	const make = (credential: { accessToken: string }): SubscriptionTransport => ({
		async listModels() {
			calls.list += 1
			return options.models ?? [{ id: 'gpt-big' }, { id: 'gpt-mini' }, { id: 'gpt-nano-x' }]
		},
		async run(req) {
			calls.run.push(req.model)
			calls.tokens.push(credential.accessToken)
			const out = options.run ? options.run(req.model) : '{"answers":{}}'
			if (out instanceof Error) throw out
			return { text: out }
		},
	})
	return { calls, make }
}

let token = 0
const freshCredential = async () => ({ accessToken: `token-${++token}`, accountId: 'acct' })

describe('rankSmallModels', () => {
	it('puts ids that name a small size first and keeps the plan order for the rest', () => {
		expect(
			rankSmallModels([
				{ id: 'big-1' },
				{ id: 'thing-mini' },
				{ id: 'other' },
				{ id: 'thing-luna' },
				{ id: 'tiny-nano' },
			]),
		).toEqual(['tiny-nano', 'thing-luna', 'thing-mini', 'big-1', 'other'])
	})
	it('leaves out what is not a chat model and invents nothing', () => {
		expect(rankSmallModels([{ id: 'x-image-1' }, { id: 'text-embed' }])).toEqual([])
		expect(rankSmallModels([{ id: 'plain-model' }])).toEqual(['plain-model'])
	})
})

describe('the ChatGPT plan route', () => {
	it('lists the plan once, picks the smallest listed model and asks it', async () => {
		const t = fakeTransport({})
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await route.complete(request())
		await route.complete(request())
		expect(t.calls.list).toBe(1)
		expect(t.calls.run).toEqual(['gpt-nano-x', 'gpt-nano-x'])
		expect(route.status()).toMatchObject({ state: 'ready', calls: 2, model: 'gpt-nano-x' })
	})

	it('names no model of its own: whatever the plan lists is what it uses', async () => {
		const t = fakeTransport({ models: [{ id: 'zzz-unlisted-anywhere' }] })
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await route.complete(request())
		expect(t.calls.run).toEqual(['zzz-unlisted-anywhere'])
	})

	it('tries the saved model first while the plan still lists it', async () => {
		const t = fakeTransport({})
		const route = createSubscriptionRoute({
			credential: freshCredential,
			transport: t.make,
			savedModel: 'gpt-big',
		})
		await route.complete(request())
		expect(t.calls.run).toEqual(['gpt-big'])
	})

	it('falls back down the plan listing when a model is refused, and remembers the one that answered', async () => {
		const refuse = Object.assign(new Error('model not available'), { status: 404 })
		const t = fakeTransport({ run: (model) => (model === 'gpt-nano-x' ? refuse : 'ok') })
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await route.complete(request())
		expect(t.calls.run).toEqual(['gpt-nano-x', 'gpt-mini'])
		await route.complete(request())
		expect(t.calls.run).toEqual(['gpt-nano-x', 'gpt-mini', 'gpt-mini'])
	})

	it('reads a fresh sign-in for every call', async () => {
		const t = fakeTransport({})
		token = 0
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await route.complete(request())
		await route.complete(request())
		await route.complete(request())
		expect(t.calls.tokens).toEqual(['token-1', 'token-2', 'token-3'])
	})

	it('renews the stored sign-in through the one refresh, however many calls arrive together', async () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-sub-route-'))
		roots.push(root)
		const now = Date.now()
		const payload = (expiresAt: number) =>
			`h.${Buffer.from(
				JSON.stringify({
					exp: Math.floor(expiresAt / 1_000),
					'https://api.openai.com/auth': { chatgpt_account_id: 'acct-1' },
				}),
			).toString('base64url')}.s`
		writeStoredCodexCredential(
			{
				accessToken: payload(now - 1),
				refreshToken: 'r1',
				expiresAt: now - 1,
				accountId: 'acct-1',
			},
			root,
		)
		const renewed = payload(now + 3_600_000)
		const fetchFn = vi.fn<typeof fetch>(
			async () =>
				new Response(JSON.stringify({ access_token: renewed, refresh_token: 'r2' }), {
					status: 200,
				}),
		)
		const t = fakeTransport({})
		const route = createSubscriptionRoute({
			refresh: { home: root, fetch: fetchFn, authOrigin: 'https://auth.example.test', now },
			transport: t.make,
		})
		await Promise.all([
			route.complete(request()),
			route.complete(request()),
			route.complete(request()),
		])
		expect(fetchFn).toHaveBeenCalledTimes(1)
		expect(new Set(t.calls.tokens)).toEqual(new Set([renewed]))
	})

	it('steps aside quietly at the call cap: no more network, one sentence', async () => {
		const t = fakeTransport({})
		const said: string[] = []
		const route = createSubscriptionRoute({
			credential: freshCredential,
			transport: t.make,
			maxCalls: 2,
			onOff: (_reason, sentence) => said.push(sentence),
		})
		await route.complete(request())
		await route.complete(request())
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(t.calls.run).toHaveLength(2)
		expect(said).toHaveLength(1)
		expect(route.status().state).toBe('capped')
		expect(subscriptionPausedLine(route.status())).toMatch(/paused for this session/)
	})

	it('uses 60 calls unless told otherwise', async () => {
		const t = fakeTransport({})
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		for (let i = 0; i < 60; i++) await route.complete(request())
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(t.calls.run).toHaveLength(60)
	})

	it('switches off for the session on a 429 and never retries', async () => {
		const limit = Object.assign(new Error('usage_limit_reached'), { status: 429 })
		const t = fakeTransport({ run: () => limit })
		const said: string[] = []
		const route = createSubscriptionRoute({
			credential: freshCredential,
			transport: t.make,
			onOff: (_reason, sentence) => said.push(sentence),
		})
		await expect(route.complete(request())).rejects.toMatchObject({ status: 429 })
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(t.calls.run).toHaveLength(1)
		expect(said).toHaveLength(1)
		expect(route.status().state).toBe('limit')
	})

	it('switches off on the plan limit even without a status', async () => {
		const t = fakeTransport({ run: () => new Error('usage_limit_reached: resets later') })
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(route.status().state).toBe('limit')
	})

	it('does not switch off for an ordinary failure', async () => {
		const t = fakeTransport({ run: () => new Error('connection reset') })
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await expect(route.complete(request())).rejects.toThrow('connection reset')
		expect(route.status().state).toBe('ready')
	})

	it('stops at the abort and does not try the next model', async () => {
		const controller = new AbortController()
		const t = fakeTransport({
			run: () => {
				controller.abort()
				return Object.assign(new Error('aborted'), { status: 404 })
			},
		})
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await expect(route.complete(request({ signal: controller.signal }))).rejects.toThrow()
		expect(t.calls.run).toHaveLength(1)
	})
})

describe('which subscription', () => {
	const entry = (id: string, source: string) =>
		({
			entry: { id, subscriptionLogin: 'device' },
			source: { kind: source },
			alternatives: [],
		}) as never
	it('offers the ChatGPT plan only when it is signed in, and never the others', () => {
		expect(
			signedInDecisionSubscriptions([entry('codex', 'stored'), entry('anthropic', 'claude-file')]),
		).toEqual(['codex'])
		expect(signedInDecisionSubscriptions([entry('codex', 'env')])).toEqual([])
		expect(signedInDecisionSubscriptions([])).toEqual([])
	})
	it('prefers the subscription the chat already runs on', () => {
		expect(chooseSubscriptionRoute({ signedIn: ['codex'], activeProviderId: 'codex' })).toEqual({
			route: 'codex',
			sameAsChat: true,
		})
		expect(chooseSubscriptionRoute({ signedIn: ['codex'], activeProviderId: 'anthropic' })).toEqual(
			{ route: 'codex', sameAsChat: false },
		)
		expect(chooseSubscriptionRoute({ signedIn: [] })).toBeUndefined()
	})
})
