import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDecisionTool } from '@namzu/decision'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { loadConfig } from '../../../config/load.js'
import {
	SUBSCRIPTION_CONNECTED_POINTS,
	connectionToBlock,
	decisionPlaceLabel,
	decisionStatusLine,
	readConnection,
	readDecisionKey,
	writeConnection,
} from '../connection.js'
import {
	buildDecisionProviderConfig,
	maybeCreateDecisionModel,
	maybeCreateDecisionTool,
	warmSubscriptionRoute,
} from '../model.js'
import { createDecisionPoints, decisionPointTimeoutMs } from '../points.js'
import { connectsWithoutAsking, planDecisionRoute } from '../route-order.js'
import {
	connectedNotice,
	decisionPrivacyNote,
	saveConnection,
	testDecisionConnection,
} from '../setup.js'
import {
	SUBSCRIPTION_OFFER_NOTICE,
	SUBSCRIPTION_OFFER_TITLE,
	SUBSCRIPTION_PRIVACY_LINE,
	SUBSCRIPTION_STATUS_LABEL,
	createSubscriptionRoute,
	resetSharedSubscriptionRoutes,
	sharedSubscriptionRoute,
	subscriptionRouteKey,
	subscriptionRouteStatus,
} from '../subscription.js'

function scratch() {
	const home = mkdtempSync(join(tmpdir(), 'namzu-sub-wiring-'))
	mkdirSync(join(home, '.namzu'), { recursive: true })
	return { home, opts: { home, env: {} as NodeJS.ProcessEnv } }
}
const load = (opts: { home: string; env: NodeJS.ProcessEnv }) =>
	loadConfig({ ...opts, cwd: mkdtempSync(join(tmpdir(), 'cwd-')) })

afterEach(() => {
	resetSharedSubscriptionRoutes()
	vi.useRealTimers()
})

const yes = (confidence = 'high') => ({
	text: JSON.stringify({ answers: { q1: { answer: 'yes', confidence } } }),
})

describe('the saved connection and the config block', () => {
	it('saves a subscription with no key, the quiet point set, and nothing for pick', () => {
		const { opts } = scratch()
		saveConnection({ kind: 'subscription', route: 'codex' }, opts)
		expect(readConnection(opts)).toEqual({ provider: 'subscription', route: 'codex' })
		expect(readDecisionKey(opts)).toBeNull()
		expect(load(opts).decision).toEqual({
			provider: 'subscription',
			route: 'codex',
			points: { notify: 'on', memory: 'shadow', skill: 'on', goal: 'on', pick: 'off' },
		})
		expect(SUBSCRIPTION_CONNECTED_POINTS.memory).toBe('shadow')
	})

	it('reads the call cap and a saved model from the config', () => {
		const { opts, home } = scratch()
		writeConnection(
			{ provider: 'subscription', route: 'codex', model: 'some-model', maxCallsPerSession: 25 },
			opts,
		)
		expect(readConnection(opts)).toMatchObject({ model: 'some-model', maxCallsPerSession: 25 })
		saveConnection({ kind: 'subscription', route: 'codex', model: 'm' }, opts)
		expect(readFileSync(join(home, '.namzu', 'config.yaml'), 'utf8')).toContain('route: codex')
	})

	it('refuses a route that is not offered and a cap that is not a whole number', () => {
		const { opts, home } = scratch()
		const write = (body: string) => {
			writeFileSync(join(home, '.namzu', 'config.yaml'), body)
		}
		write('decision:\n  provider: subscription\n  route: anthropic\n')
		expect(() => load(opts)).toThrow(/route/)
		write('decision:\n  provider: subscription\n  route: codex\n  maxCallsPerSession: 0\n')
		expect(() => load(opts)).toThrow(/maxCallsPerSession/)
		write('decision:\n  provider: subscription\n  route: codex\n  url: http://x\n')
		expect(() => load(opts)).toThrow(/not a decision setting/)
	})

	it('says where it runs in the words of the status line', () => {
		const block = connectionToBlock({ provider: 'subscription', route: 'codex' })
		expect(decisionPlaceLabel(block)).toBe('Through your ChatGPT plan')
		expect(decisionStatusLine({ config: block, connected: true, env: {} })).toBe(
			`Connected · ${SUBSCRIPTION_STATUS_LABEL} · notify on, memory shadow, skill on, goal on`,
		)
		expect(SUBSCRIPTION_STATUS_LABEL).toBe('Decision model: your ChatGPT plan')
	})

	it('shows the privacy line for this connection', () => {
		expect(decisionPrivacyNote({ provider: 'subscription', route: 'codex' })).toBe(
			'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.',
		)
		expect(SUBSCRIPTION_PRIVACY_LINE).toBe(
			'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.',
		)
	})
})

describe('the status line when the route has stepped aside', () => {
	it('says so, once the shared route hit its cap, and not before', async () => {
		const block = { provider: 'subscription', route: 'codex', maxCallsPerSession: 2 } as const
		const line = () =>
			decisionStatusLine({ config: connectionToBlock(block), connected: true, env: {} })
		expect(line()).not.toMatch(/paused/)
		const route = sharedSubscriptionRoute(subscriptionRouteKey(block), {
			credential: async () => ({ accessToken: 't', accountId: 'a' }),
			transport: () => ({ listModels: async () => [{ id: 'm' }], run: async () => yes() }),
			maxCalls: 2,
		})
		const request = {
			system: 's',
			user: 'u',
			schema: {},
			maxTokens: 8,
			signal: new AbortController().signal,
		}
		await route.complete(request)
		await route.complete(request).catch(() => {})
		expect(line()).toMatch(/Quick decisions paused for this session \(2 calls\)/)
	})
})

describe('building the model', () => {
	const block = { provider: 'subscription', route: 'codex' } as const

	it('uses the 4 s deadline for the points and shares one route per connection', async () => {
		const route = createSubscriptionRoute({
			credential: async () => ({ accessToken: 't', accountId: 'a' }),
			transport: () => ({ listModels: async () => [{ id: 'm' }], run: async () => yes() }),
			maxCalls: 1,
		})
		const first = buildDecisionProviderConfig(block, {}, { subscriptionRoute: route })
		expect(first).toMatchObject({ provider: 'subscription', timeoutMs: 4000 })
		const a = sharedSubscriptionRoute('k')
		expect(sharedSubscriptionRoute('k')).toBe(a)
		const counted = { ...block, maxCallsPerSession: 3 }
		sharedSubscriptionRoute(subscriptionRouteKey(counted), {
			credential: async () => ({ accessToken: 't', accountId: 'a' }),
			transport: () => ({ listModels: async () => [{ id: 'm' }], run: async () => yes() }),
			maxCalls: 3,
		})
		const one = buildDecisionProviderConfig(counted, {})
		const two = buildDecisionProviderConfig(counted, {})
		if (one.provider !== 'subscription' || two.provider !== 'subscription') throw new Error('no')
		const request = {
			system: 's',
			user: 'u',
			schema: {},
			maxTokens: 8,
			signal: new AbortController().signal,
		}
		// Both reach the one counter of the session: the listing and two asks are three requests.
		await one.complete(request)
		await two.complete(request)
		expect(subscriptionRouteStatus(counted)).toMatchObject({ state: 'ready', calls: 3 })
	})

	it('makes no model when the kill switch is set', () => {
		expect(maybeCreateDecisionModel(block, { NAMZU_NO_DECISION: '1' })).toBeUndefined()
	})

	it('gives the decide tool a 5 s deadline where the points get 4 s', async () => {
		vi.useFakeTimers()
		let finish: (() => void) | undefined
		const route = {
			warm: async () => true,
			status: () => ({ state: 'ready', calls: 0 }) as const,
			complete: () =>
				new Promise<{ text: string }>((resolve) => {
					finish = () => resolve(yes())
				}),
		}
		const model = maybeCreateDecisionModel(block, {}, { subscriptionRoute: route })
		const viaPoints = model?.yesno('s', 'q?')
		const settled = expect(viaPoints).rejects.toMatchObject({ code: 'timeout' })
		await vi.advanceTimersByTimeAsync(4_100)
		await settled
		const tool = maybeCreateDecisionTool(block, {}, { subscriptionRoute: route })
		expect(tool).toBeDefined()
		const run = tool?.execute(
			{ kind: 'yesno', question: 'q?', context: 'c' } as never,
			{ abortSignal: new AbortController().signal } as never,
		)
		await vi.advanceTimersByTimeAsync(4_500)
		finish?.()
		const result = (await run) as { output: string }
		expect(result.output).toMatch(/P\(true\) = 0\.9/)
		void createDecisionTool
	})
})

describe('the connection test', () => {
	const conn = { provider: 'subscription', route: 'codex' } as const
	const route = (complete: () => Promise<{ text: string }>) => ({
		warm: async () => true,
		status: () => ({ state: 'ready', calls: 0 }) as const,
		complete,
	})

	it('answers in words with the latency, and is not flagged as uncalibrated', async () => {
		let t = 1_000
		const result = await testDecisionConnection(
			conn,
			{},
			{
				subscriptionRoute: route(async () => {
					t += 1_800
					return yes()
				}),
				now: () => t,
			},
		)
		expect(result).toEqual({ ok: true, ms: 1800 })
		expect(connectedNotice(result, conn)).toBe('Connected · answered in 1.8 s')
	})

	it('waits 5 s, not 3, and says so when nothing comes', async () => {
		vi.useFakeTimers()
		const pending = testDecisionConnection(
			conn,
			{},
			{ subscriptionRoute: route(() => new Promise(() => {})), startTimeout: undefined },
		)
		// Not yet: the test waits 5 s, longer than the 4 s a quick decision gets.
		await vi.advanceTimersByTimeAsync(4_100)
		let settled = false
		void pending.then(() => {
			settled = true
		})
		await vi.advanceTimersByTimeAsync(0)
		expect(settled).toBe(false)
		await vi.advanceTimersByTimeAsync(1_000)
		const result = await pending
		expect(result).toMatchObject({ ok: false })
		expect((result as { reason: string }).reason).toMatch(/5 s/)
	})
})

describe('route order', () => {
	const base = {
		saved: false,
		signedIn: [] as const,
		hasOpenRouterKey: false,
		localServerFound: false,
	}
	it('goes: saved, signed-in subscription, OpenRouter key, this computer, off', () => {
		expect(
			planDecisionRoute({
				...base,
				saved: true,
				signedIn: ['codex'],
				hasOpenRouterKey: true,
				localServerFound: true,
			}).kind,
		).toBe('saved')
		expect(
			planDecisionRoute({
				...base,
				signedIn: ['codex'],
				hasOpenRouterKey: true,
				localServerFound: true,
			}).kind,
		).toBe('subscription')
		expect(
			planDecisionRoute({ ...base, hasOpenRouterKey: true, localServerFound: true }).kind,
		).toBe('openrouter')
		expect(planDecisionRoute({ ...base, localServerFound: true }).kind).toBe('local')
		expect(planDecisionRoute(base).kind).toBe('off')
	})
	it('connects without asking only when the chat already runs on that subscription', () => {
		const same = planDecisionRoute({ ...base, signedIn: ['codex'], activeProviderId: 'codex' })
		const other = planDecisionRoute({ ...base, signedIn: ['codex'], activeProviderId: 'anthropic' })
		expect(connectsWithoutAsking(same)).toBe(true)
		expect(connectsWithoutAsking(other)).toBe(false)
		expect(
			connectsWithoutAsking(
				planDecisionRoute({ ...base, hasOpenRouterKey: true, activeProviderId: 'codex' }),
			),
		).toBe(false)
	})
})

describe('the offer wording', () => {
	it('asks the question and says what it costs, in these words', () => {
		expect(SUBSCRIPTION_OFFER_TITLE).toBe('Use your ChatGPT plan for quick decisions?')
		expect(SUBSCRIPTION_OFFER_NOTICE).toBe('Small calls, no extra key, no download.')
	})
})

describe('the points path through a plan that takes longer than a typed service', () => {
	const block = { provider: 'subscription', route: 'codex' } as const
	const slowRoute = (delayMs: number) =>
		createSubscriptionRoute({
			credential: async () => ({ accessToken: 't', accountId: 'a' }),
			transport: () => ({
				listModels: async () => [{ id: 'm' }],
				run: () =>
					new Promise((resolve) => {
						setTimeout(() => resolve(yes()), delayMs)
					}),
			}),
		})

	it('waits for an answer that arrives after 1.5 s, where a typed service would have been given up on', async () => {
		vi.useFakeTimers()
		const entries: { outcome: string }[] = []
		const points = createDecisionPoints({
			model: maybeCreateDecisionModel(block, {}, { subscriptionRoute: slowRoute(2_500) }),
			provider: 'subscription',
			modes: { notify: 'on' },
			log: (entry) => entries.push(entry),
		})
		const asked = points.ask({ point: 'notify', state: 's', instructions: 'q?', rule: true })
		await vi.advanceTimersByTimeAsync(2_600)
		expect(await asked).toBe(0.9)
		expect(entries[0]?.outcome).toBe('answered')
	})

	it('still gives up at the plan deadline, not later', async () => {
		vi.useFakeTimers()
		const entries: { outcome: string }[] = []
		const points = createDecisionPoints({
			model: maybeCreateDecisionModel(block, {}, { subscriptionRoute: slowRoute(60_000) }),
			provider: 'subscription',
			modes: { notify: 'on' },
			log: (entry) => entries.push(entry),
		})
		const asked = points.ask({ point: 'notify', state: 's', instructions: 'q?', rule: true })
		await vi.advanceTimersByTimeAsync(4_100)
		expect(await asked).toBeUndefined()
		expect(entries[0]?.outcome).toBe('timeout')
	})

	it('gives every other provider the typed 1.5 s', () => {
		expect(decisionPointTimeoutMs('http')).toBe(1_500)
		expect(decisionPointTimeoutMs(undefined)).toBe(1_500)
		expect(decisionPointTimeoutMs('subscription')).toBe(4_000)
	})

	it('sends nothing for memory in shadow mode, and still asks where a point can act', async () => {
		const yesno = vi.fn(async () => ({ p: 0.9, calibrated: 'self-reported' as const }))
		const model = { yesno, choice: vi.fn(), score: vi.fn() } as never
		const entries: unknown[] = []
		const points = createDecisionPoints({
			model,
			provider: 'subscription',
			modes: { memory: 'shadow', notify: 'on' },
			log: (entry) => entries.push(entry),
		})
		expect(
			await points.ask({ point: 'memory', state: 'text', instructions: 'q?', rule: true }),
		).toBeUndefined()
		expect(yesno).not.toHaveBeenCalled()
		expect(entries).toEqual([])
		await points.ask({ point: 'notify', state: 'text', instructions: 'q?', rule: true })
		expect(yesno).toHaveBeenCalledTimes(1)
	})

	it('keeps asking for memory in shadow on a typed service', async () => {
		const yesno = vi.fn(async () => ({ p: 0.9, calibrated: 'logprobs' as const }))
		const model = { yesno, choice: vi.fn(), score: vi.fn() } as never
		const points = createDecisionPoints({
			model,
			provider: 'http',
			modes: { memory: 'shadow' },
			log: () => {},
		})
		await points.ask({ point: 'memory', state: 'text', instructions: 'q?', rule: true })
		expect(yesno).toHaveBeenCalledTimes(1)
	})
})

describe('a route for each session', () => {
	const block = { provider: 'subscription', route: 'codex', maxCallsPerSession: 2 } as const
	it('builds the model on the session that asks, read at each call', async () => {
		let session = 'one'
		const runs: string[] = []
		const deps = {
			sessionId: () => session,
		}
		const model = maybeCreateDecisionModel(block, {}, deps)
		expect(model).toBeDefined()
		// Seed each session's route with a fake transport under the keys the model will reach.
		for (const id of ['one', 'two']) {
			sharedSubscriptionRoute(subscriptionRouteKey(block, id), {
				credential: async () => ({ accessToken: 't', accountId: 'a' }),
				transport: () => ({
					listModels: async () => [{ id: 'm' }],
					run: async () => {
						runs.push(session)
						return yes()
					},
				}),
				maxCalls: 2,
			})
		}
		await model?.yesno('s', 'q?')
		await expect(model?.yesno('s', 'q?')).rejects.toBeDefined()
		expect(subscriptionRouteStatus(block, 'one')?.state).toBe('capped')
		session = 'two'
		await model?.yesno('s2', 'q?')
		expect(runs).toEqual(['one', 'two'])
		expect(subscriptionRouteStatus(block, 'two')?.state).toBe('ready')
		const line = (sessionId: string) =>
			decisionStatusLine({ config: connectionToBlock(block), connected: true, env: {}, sessionId })
		expect(line('one')).toMatch(/paused for this session/)
		expect(line('two')).not.toMatch(/paused/)
	})

	it('warms the route of the session before its first decision', async () => {
		let lists = 0
		const route = createSubscriptionRoute({
			credential: async () => ({ accessToken: 't', accountId: 'a' }),
			transport: () => ({
				listModels: async () => {
					lists += 1
					return [{ id: 'm' }]
				},
				run: async () => yes(),
			}),
		})
		expect(await warmSubscriptionRoute(block, {}, { subscriptionRoute: route })).toBe(true)
		expect(lists).toBe(1)
		expect(
			await warmSubscriptionRoute(block, { NAMZU_NO_DECISION: '1' }, { subscriptionRoute: route }),
		).toBe(false)
		expect(
			await warmSubscriptionRoute(
				{ provider: 'http', url: 'http://x' },
				{},
				{ subscriptionRoute: route },
			),
		).toBe(false)
		expect(lists).toBe(1)
	})
})
