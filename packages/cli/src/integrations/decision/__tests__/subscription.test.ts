import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { writeStoredCodexCredential } from '../../providers/credential-store.js'
import { PROVIDER_REGISTRY } from '../../providers/registry.js'
import {
	SubscriptionRouteOffError,
	type SubscriptionTransport,
	chooseSubscriptionRoute,
	createSubscriptionRoute,
	noDecisionSubscriptionReason,
	primeSubscriptionListing,
	rankSmallModels,
	resetSharedSubscriptionRoutes,
	sessionSubscriptionRoute,
	signedInDecisionSubscriptions,
	subscriptionPausedLine,
	subscriptionRouteStatus,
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
	it('prefers a model meant for decisions or classification, by id or by listing metadata', () => {
		expect(
			rankSmallModels([{ id: 'thing-nano' }, { id: 'plain-big' }, { id: 'text-classifier-2' }]),
		).toEqual(['text-classifier-2', 'thing-nano', 'plain-big'])
		expect(
			rankSmallModels([
				{ id: 'thing-nano' },
				{ id: 'odd-name', description: 'Built for routing and decision calls' },
				{ id: 'plain-big' },
			]),
		).toEqual(['odd-name', 'thing-nano', 'plain-big'])
		expect(rankSmallModels([{ id: 'thing-mini' }, { id: 'x1', name: 'Triage model' }])).toEqual([
			'x1',
			'thing-mini',
		])
	})
	it('leaves out what is not a chat model and invents nothing', () => {
		expect(rankSmallModels([{ id: 'x-image-1' }, { id: 'text-embed' }])).toEqual([])
		expect(rankSmallModels([{ id: 'plain-model' }])).toEqual(['plain-model'])
	})
})

describe('the ChatGPT plan route', () => {
	it('requests interactive routing only for standalone screen decisions', async () => {
		const run = vi.fn(async (_request: Parameters<SubscriptionTransport['run']>[0]) => ({
			text: 'ok',
		}))
		const route = createSubscriptionRoute({
			credential: freshCredential,
			transport: () => ({ listModels: async () => [{ id: 'gpt-mini' }], run }),
		})
		await route.completeScreenTask?.(request(), undefined, true)
		await route.complete(request())
		expect(run.mock.calls[0]?.[0].interactive).toBe(true)
		expect(run.mock.calls[1]?.[0].interactive).toBeUndefined()
	})

	it('lists the plan once, picks the smallest listed model and asks it', async () => {
		const t = fakeTransport({})
		const route = createSubscriptionRoute({ credential: freshCredential, transport: t.make })
		await route.complete(request())
		await route.complete(request())
		expect(t.calls.list).toBe(1)
		expect(t.calls.run).toEqual(['gpt-nano-x', 'gpt-nano-x'])
		expect(route.status()).toMatchObject({ state: 'ready', calls: 3, model: 'gpt-nano-x' })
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
			// One request lists the plan's models and two ask: the cap counts every request.
			maxCalls: 3,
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
		// 60 requests: the model listing is one of them.
		for (let i = 0; i < 59; i++) await route.complete(request())
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(t.calls.run).toHaveLength(59)
		expect(route.status()).toMatchObject({ state: 'capped', calls: 60 })
	})

	it('counts a retry on another model and the model listing against the cap', async () => {
		const refuse = Object.assign(new Error('model not available'), { status: 404 })
		const t = fakeTransport({ run: (model) => (model === 'gpt-nano-x' ? refuse : 'ok') })
		const route = createSubscriptionRoute({
			credential: freshCredential,
			transport: t.make,
			maxCalls: 3,
		})
		// list (1) + refused nano (2) + answered mini (3): one decision, three requests.
		await route.complete(request())
		expect(route.status()).toMatchObject({ state: 'ready', calls: 3 })
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(t.calls.run).toEqual(['gpt-nano-x', 'gpt-mini'])
		expect(route.status().state).toBe('capped')
	})

	it('warms up: reads the sign-in and lists the plan before the first decision', async () => {
		const t = fakeTransport({})
		let reads = 0
		const route = createSubscriptionRoute({
			credential: async () => {
				reads += 1
				return { accessToken: 't', accountId: 'a' }
			},
			transport: t.make,
		})
		expect(await route.warm()).toBe(true)
		expect(reads).toBe(1)
		expect(t.calls.list).toBe(1)
		expect(t.calls.run).toEqual([])
		await route.complete(request())
		// The first decision lists nothing: the warm-up did.
		expect(t.calls.list).toBe(1)
		expect(t.calls.run).toEqual(['gpt-nano-x'])
	})

	it('a failed warm-up answers false and never throws', async () => {
		const route = createSubscriptionRoute({
			credential: async () => {
				throw new Error('no sign-in')
			},
		})
		expect(await route.warm()).toBe(false)
	})

	it('names a short plain reason when the stored sign-in cannot be read, never the raw message', async () => {
		const route = createSubscriptionRoute({
			credential: async () => {
				throw new Error('ENOENT /home/someone/.namzu/secret-path')
			},
		})
		const failure = (await route.complete(request()).catch((error: unknown) => error)) as {
			safeReason?: string
		}
		expect(failure.safeReason).toBe('The ChatGPT sign-in is missing or out of date')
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

	it('lifts a pause the plan asked for after ten minutes, and tries again', async () => {
		let clock = 1_000_000
		let limited = true
		const limit = Object.assign(new Error('usage_limit_reached'), { status: 429 })
		const t = fakeTransport({ run: () => (limited ? limit : 'ok') })
		const route = createSubscriptionRoute({
			credential: freshCredential,
			transport: t.make,
			now: () => clock,
		})
		await expect(route.complete(request())).rejects.toMatchObject({ status: 429 })
		expect(route.status()).toMatchObject({ state: 'limit', resumesAt: 1_000_000 + 600_000 })
		clock += 599_000
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(t.calls.run).toHaveLength(1)
		clock += 2_000
		limited = false
		await route.complete(request())
		expect(t.calls.run).toHaveLength(2)
		expect(route.status().state).toBe('ready')
	})

	it('says when a paused route tries again', () => {
		expect(
			subscriptionPausedLine(
				{ state: 'limit', calls: 3, resumesAt: 1_000_000 + 4 * 60_000 },
				1_000_000,
			),
		).toBe('Quick decisions paused for this session (the plan has no room, trying again in 4 min)')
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

describe('a route per session', () => {
	const cfg = { route: 'codex' } as const
	it('counts each session on its own and pauses one without touching another', async () => {
		resetSharedSubscriptionRoutes()
		const limit = Object.assign(new Error('usage_limit_reached'), { status: 429 })
		let failFor: string | undefined
		let current = 'a'
		const t = fakeTransport({ run: () => (failFor === current ? limit : 'ok') })
		const deps = { credential: freshCredential, transport: t.make, maxCalls: 3 }
		const a = sessionSubscriptionRoute(cfg, 'a', deps)
		const b = sessionSubscriptionRoute(cfg, () => current, deps)
		await a.complete(request())
		await a.complete(request())
		await expect(a.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(subscriptionRouteStatus(cfg, 'a')).toMatchObject({ state: 'capped' })
		// Another session is untouched by the first one's cap.
		current = 'b'
		await b.complete(request())
		// The listing was counted once, by the session that made it; b only asks.
		expect(subscriptionRouteStatus(cfg, 'b')).toMatchObject({ state: 'ready', calls: 1 })
		// A plan limit seen in one session pauses that one only.
		failFor = 'b'
		await expect(b.complete(request())).rejects.toMatchObject({ status: 429 })
		expect(subscriptionRouteStatus(cfg, 'b')?.state).toBe('limit')
		current = 'c'
		failFor = undefined
		await sessionSubscriptionRoute(cfg, 'c', deps).complete(request())
		expect(subscriptionRouteStatus(cfg, 'c')?.state).toBe('ready')
		expect(subscriptionRouteStatus(cfg, 'a')?.state).toBe('capped')
		resetSharedSubscriptionRoutes()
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
	it('offers a sign-in Namzu did not store itself, because the route now reads it the way chat does', () => {
		expect(signedInDecisionSubscriptions([entry('codex', 'codex-file')])).toEqual(['codex'])
		expect(signedInDecisionSubscriptions([entry('codex', 'keychain')])).toEqual(['codex'])
		expect(signedInDecisionSubscriptions([entry('codex', 'stored')])).toEqual(['codex'])
	})
	it('says why nothing is offered only when another plan is connected for chat', () => {
		expect(noDecisionSubscriptionReason([entry('codex', 'codex-file')])).toBeUndefined()
		expect(noDecisionSubscriptionReason([])).toBeUndefined()
		expect(noDecisionSubscriptionReason([entry('anthropic', 'claude-file')])).toMatch(
			/ChatGPT plan/u,
		)
	})
	it('gets its token for a codex-file sign-in by rereading the Codex file, as chat does', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'decision-codex-file-'))
		roots.push(dir)
		const path = join(dir, 'auth.json')
		writeFileSync(
			path,
			JSON.stringify({ tokens: { access_token: 'file-token', account_id: 'acct-file' } }),
		)
		const t = fakeTransport({})
		const found = {
			entry: { id: 'codex', subscriptionLogin: 'device' },
			source: { kind: 'codex-file', path },
			alternatives: [],
			apiKey: 'stale-token',
			codex: { accountId: 'stale', origin: 'codex-file' },
		} as never
		const route = createSubscriptionRoute({ detect: async () => [found], transport: t.make })
		await route.complete(request())
		expect(t.calls.tokens).toEqual(['file-token', 'file-token'].slice(0, t.calls.tokens.length))
		expect(t.calls.tokens.length).toBeGreaterThan(0)
	})
	it('gets its token for a keychain sign-in from what discovery read, as chat does', async () => {
		const t = fakeTransport({})
		const found = {
			entry: { id: 'codex', subscriptionLogin: 'device' },
			source: { kind: 'keychain', service: 'x' },
			alternatives: [],
			apiKey: 'keychain-token',
			codex: { accountId: 'acct-k', origin: 'codex-file' },
		} as never
		const route = createSubscriptionRoute({ detect: async () => [found], transport: t.make })
		await route.complete(request())
		expect(new Set(t.calls.tokens)).toEqual(new Set(['keychain-token']))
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

describe('the model listing and the allowance', () => {
	const plan = {
		entry: PROVIDER_REGISTRY.codex,
		source: { kind: 'session' } as const,
		alternatives: [],
		baseUrl: PROVIDER_REGISTRY.codex.defaultBaseUrl,
		codex: { origin: 'stored', accountId: 'acct' } as const,
	}
	afterEach(resetSharedSubscriptionRoutes)

	it('reuses the screen catalogue while honoring the saved model and session cap', async () => {
		const cfg = { route: 'codex', model: 'chosen', maxCallsPerSession: 1 } as const
		const t = fakeTransport({})
		const route = sessionSubscriptionRoute(cfg, 'panel', {
			credential: freshCredential,
			transport: t.make,
			maxCalls: 1,
			savedModel: cfg.model,
		})
		primeSubscriptionListing(cfg, plan, [{ id: 'mini' }, { id: 'chosen' }])
		await route.complete(request())
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(t.calls.list).toBe(0)
		expect(t.calls.run).toEqual(['chosen'])
		expect(route.status()).toMatchObject({ state: 'capped', calls: 1 })
	})

	it('never shares a catalogue or working model across sign-ins or service overrides', async () => {
		const cfg = { route: 'codex' } as const
		const t = fakeTransport({ models: [{ id: 'from-live-list' }] })
		let accountId = 'acct'
		let baseURL: string | undefined
		const route = sessionSubscriptionRoute(cfg, 'panel', {
			credential: async () => ({ accessToken: 'token', accountId, baseURL }),
			transport: t.make,
		})
		primeSubscriptionListing(cfg, { ...plan, baseUrl: 'https://example.invalid' }, [
			{ id: 'other' },
		])
		primeSubscriptionListing(cfg, plan, [{ id: 'image-model' }])
		primeSubscriptionListing(cfg, plan, [{ id: 'from-panel' }])
		await route.complete(request())
		accountId = 'other'
		await route.complete(request())
		accountId = 'acct'
		baseURL = 'https://example.invalid'
		await route.complete(request())
		baseURL = undefined
		await route.complete(request())
		expect(t.calls.list).toBe(2)
		expect(t.calls.run).toEqual(['from-panel', 'from-live-list', 'from-live-list', 'from-panel'])
		expect(route.status()).toMatchObject({ calls: 6 })
	})

	it('reserves a pending listing against the same session cap when the account changes', async () => {
		const cfg = { route: 'codex' } as const
		let start = () => {}
		const started = new Promise<void>((resolve) => {
			start = resolve
		})
		let finish = () => {}
		const listing = new Promise<void>((resolve) => {
			finish = resolve
		})
		let accountId = 'other'
		const run = vi.fn(async () => ({ text: 'done' }))
		const route = sessionSubscriptionRoute(cfg, 'panel', {
			credential: async () => ({ accessToken: 'token', accountId }),
			maxCalls: 1,
			transport: () => ({
				async listModels() {
					start()
					await listing
					return [{ id: 'other' }]
				},
				run,
			}),
		})
		const warming = route.warm()
		await started
		accountId = 'acct'
		primeSubscriptionListing(cfg, plan, [{ id: 'from-panel' }])
		try {
			await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		} finally {
			finish()
		}
		expect(await warming).toBe(true)
		expect(run).not.toHaveBeenCalled()
		expect(route.status().calls).toBe(1)
	})

	it('does not spend the allowance on a listing that was aborted, however often it is asked', async () => {
		let attempts = 0
		let started: () => void = () => {}
		const route = createSubscriptionRoute({
			credential: freshCredential,
			maxCalls: 3,
			transport: () => ({
				listModels: async (signal) => {
					attempts += 1
					started()
					// The listing outlives the caller; the caller's own signal is not what stops it.
					return await new Promise((_resolve, reject) =>
						signal.addEventListener('abort', () => reject(signal.reason)),
					)
				},
				run: async () => ({ text: 'ok' }),
			}),
		})
		for (let i = 0; i < 5; i++) {
			const controller = new AbortController()
			const listing = new Promise<void>((resolve) => {
				started = resolve
			})
			const asked = route.complete(request({ signal: controller.signal }))
			if (i === 0) await listing
			else await new Promise((resolve) => setTimeout(resolve, 0))
			controller.abort(new Error('caller gave up'))
			await expect(asked).rejects.toThrow('caller gave up')
		}
		// The listing is shared and still running: the caller gave up, the listing did not restart.
		expect(attempts).toBe(1)
		expect(route.status()).toMatchObject({ state: 'ready', calls: 0 })
	})

	it('counts a successful listing once and shares it with a second session', async () => {
		resetSharedSubscriptionRoutes()
		const cfg = { route: 'codex' } as const
		const t = fakeTransport({})
		const deps = { credential: freshCredential, transport: t.make }
		// A warm-up for no session at all, then the first decision of a real one.
		expect(await sessionSubscriptionRoute(cfg, undefined, deps).warm()).toBe(true)
		await sessionSubscriptionRoute(cfg, 'real', deps).complete(request())
		expect(t.calls.list).toBe(1)
		expect(subscriptionRouteStatus(cfg, 'real')).toMatchObject({ calls: 1 })
		resetSharedSubscriptionRoutes()
	})

	it('lifts the call cap after ten minutes and counts again', async () => {
		let clock = 1_000_000
		const t = fakeTransport({})
		const route = createSubscriptionRoute({
			credential: freshCredential,
			transport: t.make,
			maxCalls: 2,
			now: () => clock,
		})
		await route.complete(request())
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		expect(route.status().state).toBe('capped')
		clock += 599_000
		await expect(route.complete(request())).rejects.toBeInstanceOf(SubscriptionRouteOffError)
		clock += 2_000
		expect(route.status()).toMatchObject({ state: 'ready', calls: 0 })
		await route.complete(request())
		expect(t.calls.run).toHaveLength(2)
	})
})
