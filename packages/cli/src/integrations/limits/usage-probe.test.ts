import { describe, expect, it } from 'vitest'
import { createLimitsFeed } from '../../commands/desktop-limits-feed.js'
import {
	CLAUDE_USAGE_URL_ENV,
	CODEX_USAGE_URL_ENV,
	parseClaudeUsage,
	parseCodexUsage,
	planName,
	probeAccounts,
} from './usage-probe.js'

const SECRET = 'sk-ant-oat01-SECRET-TOKEN-VALUE'

describe('parseClaudeUsage', () => {
	it('reads the session, the week and the per-model weeks, with reset moments in any form', () => {
		const windows = parseClaudeUsage({
			five_hour: { utilization: 27, resets_at: '2026-12-06T14:30:00.000Z' },
			seven_day: { utilization: 61.5, resets_at: 1_796_000_000 },
			seven_day_sonnet: { utilization: 9, resets_at: null },
			seven_day_opus: null,
			junk: 1,
		})
		expect(windows.map((w) => w.label)).toEqual([
			'Current session',
			'Current week (all models)',
			'Current week (Sonnet only)',
		])
		expect(windows[0]).toEqual({
			label: 'Current session',
			usedFraction: 0.27,
			resetsAt: Date.parse('2026-12-06T14:30:00.000Z'),
		})
		expect(windows[1]?.resetsAt).toBe(1_796_000_000_000)
		expect(windows[2]).not.toHaveProperty('resetsAt')
	})
	it('says nothing for a body it does not know', () => {
		expect(parseClaudeUsage('x')).toEqual([])
		expect(parseClaudeUsage({ five_hour: { utilization: 'a' } })).toEqual([])
	})
})

describe('parseCodexUsage', () => {
	it('names the windows by their length and keeps the plan', () => {
		const out = parseCodexUsage({
			plan_type: 'pro',
			rate_limit: {
				primary_window: { used_percent: 40, limit_window_seconds: 18000, reset_at: 1_796_000_000 },
				secondary_window: {
					used_percent: 12,
					limit_window_seconds: 604800,
					reset_after_seconds: 90,
				},
			},
		})
		expect(out.plan).toBe('pro')
		expect(out.windows.map((w) => [w.label, w.usedFraction])).toEqual([
			['Current session', 0.4],
			['Current week (all models)', 0.12],
		])
		expect(planName('pro')).toBe('Pro')
		const relative = parseCodexUsage(
			{ rate_limit: { primary_window: { used_percent: 1, reset_after_seconds: 90 } } },
			1_000_000,
		)
		expect(relative.windows[0]?.resetsAt).toBe(1_090_000)
	})

	it('reads the full shape the service returns, with extra fields ignored and over-100 clamped', () => {
		const out = parseCodexUsage(
			{
				plan_type: 'prolite',
				rate_limit: {
					allowed: true,
					limit_reached: true,
					primary_window: {
						used_percent: 120,
						limit_window_seconds: 18000,
						reset_after_seconds: 600,
						reset_at: 1_796_000_000,
					},
					secondary_window: {
						used_percent: 42,
						limit_window_seconds: 604800,
						reset_after_seconds: 90_000,
						reset_at: 1_796_100_000,
					},
				},
				credits: { has_credits: false },
				additional_rate_limits: [],
				rate_limit_reached_type: { type: 'rate_limit_reached' },
			},
			1_000_000,
		)
		expect(out.plan).toBe('prolite')
		expect(out.windows).toEqual([
			{ label: 'Current session', usedFraction: 1, resetsAt: 1_796_000_000_000 },
			{ label: 'Current week (all models)', usedFraction: 0.42, resetsAt: 1_796_100_000_000 },
		])
	})
})

const found = (id: string, extra: Record<string, unknown> = {}) =>
	({
		entry: { id, label: id, subscriptionLogin: {} },
		source: { kind: id === 'codex' ? 'codex-file' : 'claude-file', path: '/x' },
		alternatives: [],
		...extra,
	}) as never

describe('probeAccounts', () => {
	it('asks the stored sign-in, sends no message, and keeps no token in what it returns', async () => {
		const calls: { url: string; headers: Record<string, string>; method?: string }[] = []
		const fetchImpl = (async (url: string, init: RequestInit) => {
			calls.push({ url, headers: init.headers as Record<string, string>, method: init.method })
			return new Response(
				JSON.stringify(
					url.includes('claude')
						? { five_hour: { utilization: 10, resets_at: 1_796_000_000 } }
						: { plan_type: 'plus', rate_limit: { primary_window: { used_percent: 5 } } },
				),
			)
		}) as unknown as typeof fetch
		const out = await probeAccounts({
			fetch: fetchImpl,
			env: {
				[CLAUDE_USAGE_URL_ENV]: 'http://127.0.0.1:1/claude',
				[CODEX_USAGE_URL_ENV]: 'http://127.0.0.1:1/codex',
			},
			now: () => 5,
			detect: async () => [
				found('anthropic', { apiKey: SECRET }),
				found('codex', {
					apiKey: 'codex-token',
					codex: { accountId: 'acct', origin: 'codex-file' },
				}),
				found('openrouter', {
					apiKey: 'k',
					source: { kind: 'env', envName: 'OPENROUTER_API_KEY' },
				}),
			],
		})
		expect(calls.map((c) => c.method)).toEqual(['GET', 'GET'])
		expect(calls.find((c) => c.url.endsWith('/claude'))?.headers.authorization).toBe(
			`Bearer ${SECRET}`,
		)
		expect(calls.find((c) => c.url.endsWith('/codex'))?.headers['chatgpt-account-id']).toBe('acct')
		expect(out.subscriptions.map((a) => a.provider)).toEqual(['anthropic', 'codex'])
		expect(out.keys).toEqual([{ provider: 'openrouter', label: 'openrouter' }])
		expect(JSON.stringify(out)).not.toContain(SECRET)
	})
	it('turns a refusal, a dead network and an unknown answer into one reason each', async () => {
		const reasonFor = async (impl: () => Promise<Response>) =>
			(
				await probeAccounts({
					fetch: impl as unknown as typeof fetch,
					env: {},
					now: () => 1,
					detect: async () => [
						found('codex', { apiKey: 't', codex: { accountId: 'a', origin: 'codex-file' } }),
					],
				})
			).subscriptions[0]?.unavailable?.reason
		expect(await reasonFor(async () => new Response('no', { status: 401 }))).toBe('expired')
		expect(await reasonFor(async () => new Response('no', { status: 404 }))).toBe('unsupported')
		expect(await reasonFor(async () => new Response('no', { status: 500 }))).toBe('failed')
		expect(
			await reasonFor(async () => {
				throw new TypeError('fetch failed')
			}),
		).toBe('offline')
	})
})

describe('the feed with a probe', () => {
	it('lists an account the replies never built, asks once a minute, and Refresh asks again after a few seconds', async () => {
		let now = 1_000_000
		let asked = 0
		const feed = createLimitsFeed({
			sources: () => [],
			now: () => now,
			notify: () => {},
			probe: async () => {
				asked += 1
				return {
					subscriptions: [
						{
							provider: 'anthropic',
							label: 'Claude',
							kind: 'sign-in',
							plan: 'Max',
							windows: [{ label: 'Current session', usedFraction: 0.5 }],
							asOf: now,
						},
						{
							provider: 'codex',
							label: 'Codex',
							kind: 'sign-in',
							unavailable: { reason: 'expired' },
							asOf: now,
						},
					],
					keys: [],
				}
			},
		})
		const first = await feed.refresh()
		expect(first.providers.map((p) => [p.provider, p.plan, p.unavailable?.reason])).toEqual([
			['anthropic', 'Max', undefined],
			['codex', undefined, 'expired'],
		])
		now += 10_000
		await feed.refresh()
		expect(asked).toBe(1)
		await feed.refresh({ force: true })
		expect(asked).toBe(2)
	})
	it('keeps what replies carried when the subscription cannot be read', async () => {
		const feed = createLimitsFeed({
			sources: () => [
				{
					id: 'anthropic',
					label: 'Claude',
					kind: 'sign-in',
					providers: [
						{
							readLimits: async () => ({
								windows: [{ label: '5-hour limit', usedFraction: 0.3 }],
								asOf: 7,
							}),
						},
					],
				},
			],
			passive: new Set(['anthropic']),
			now: () => 9,
			notify: () => {},
			probe: async () => ({
				subscriptions: [
					{
						provider: 'anthropic',
						label: 'Claude',
						kind: 'sign-in',
						unavailable: { reason: 'offline' },
						asOf: 9,
					},
				],
				keys: [],
			}),
		})
		const view = await feed.refresh()
		expect(view.providers[0]?.windows?.[0]?.label).toBe('5-hour limit')
		// The numbers stay, dated by their own reading, and the failed ask is said beside them.
		expect(view.providers[0]?.asOf).toBe(7)
		expect(view.providers[0]?.unavailable).toEqual({ reason: 'offline' })
	})
})
