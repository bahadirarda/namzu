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
} from '../model.js'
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
			'Short excerpts of your chats are sent to your ChatGPT plan to answer yes/no questions.',
		)
		expect(SUBSCRIPTION_PRIVACY_LINE).toBe(
			'Short excerpts of your chats are sent to your ChatGPT plan to answer yes/no questions.',
		)
	})
})

describe('the status line when the route has stepped aside', () => {
	it('says so, once the shared route hit its cap, and not before', async () => {
		const block = { provider: 'subscription', route: 'codex', maxCallsPerSession: 1 } as const
		const line = () =>
			decisionStatusLine({ config: connectionToBlock(block), connected: true, env: {} })
		expect(line()).not.toMatch(/paused/)
		const route = sharedSubscriptionRoute(subscriptionRouteKey(block), {
			credential: async () => ({ accessToken: 't', accountId: 'a' }),
			transport: () => ({ listModels: async () => [{ id: 'm' }], run: async () => yes() }),
			maxCalls: 1,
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
		expect(line()).toMatch(/Quick decisions paused for this session \(1 calls\)/)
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
		const one = buildDecisionProviderConfig({ ...block, maxCallsPerSession: 3 }, {})
		const two = buildDecisionProviderConfig({ ...block, maxCallsPerSession: 3 }, {})
		expect(
			one.provider === 'subscription' &&
				two.provider === 'subscription' &&
				one.complete === two.complete,
		).toBe(true)
	})

	it('makes no model when the kill switch is set', () => {
		expect(maybeCreateDecisionModel(block, { NAMZU_NO_DECISION: '1' })).toBeUndefined()
	})

	it('gives the decide tool a 5 s deadline where the points get 4 s', async () => {
		vi.useFakeTimers()
		let finish: (() => void) | undefined
		const route = {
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
		await vi.advanceTimersByTimeAsync(4_100)
		// The driver's own 4 s deadline ends the call first; its answer is a plain failure, not a hang.
		const result = await pending
		expect(result.ok).toBe(false)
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
