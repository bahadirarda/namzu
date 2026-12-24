import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LimitsProviderNotice } from '../shared/limits-protocol.js'
import type { UsageFigures, UsageReport } from '../shared/usage-report-protocol.js'
import { niceTicks } from './usage-report-model.js'
import { UsageResults } from './usage-report.js'
import { UsageSection } from './usage-section.js'
import { parseBudgetDraft } from './usage-settings-model.js'

function account(notice: Partial<LimitsProviderNotice>, budgets = {}) {
	return renderToStaticMarkup(
		createElement(UsageSection, {
			control: {
				view: { providers: [{ provider: 'codex', label: 'ChatGPT', kind: 'sign-in', ...notice }] },
				now: () => 3_600_000,
				onOpen: () => {},
				onBudget: () => {},
				budgets,
			},
		}),
	)
}

describe('Usage account readings', () => {
	it('waits for a reading before suggesting sign-in', () => {
		const html = renderToStaticMarkup(
			createElement(UsageSection, {
				control: {
					view: undefined,
					now: () => 0,
					budgets: {},
					onBudget: () => {},
					onOpen: () => {},
					onSignIn: () => {},
				},
			}),
		)
		expect(html).toContain('Reading accounts')
		expect(html).toContain('class="usage-accounts-loading" aria-hidden="true"')
		expect(html).not.toContain('Nothing to show')
		expect(html).not.toContain('Manage models')
	})

	it('keeps accounts and their windows in place when a later limit is more urgent', () => {
		const html = renderToStaticMarkup(
			createElement(UsageSection, {
				control: {
					view: {
						providers: [
							{
								provider: 'one',
								label: 'First',
								kind: 'sign-in',
								windows: [{ label: 'Session', usedFraction: 0.8 }],
							},
							{
								provider: 'two',
								label: 'Second',
								kind: 'sign-in',
								windows: [
									{ label: 'Short', usedFraction: 0.2 },
									{ label: 'Weekly', usedFraction: 0.95 },
								],
							},
						],
					},
					currentProvider: 'one',
					now: () => 0,
					budgets: {},
					onBudget: () => {},
					onOpen: () => {},
				},
			}),
		)
		expect(html).toMatch(
			/First.*Getting close.*80%.*Second.*Short.*20%.*Weekly.*Almost used up.*95%/,
		)
	})

	it('accepts dollar amounts and rejects other numeric formats', () => {
		for (const draft of ['0x10', '1e2', '1,5', '$']) expect(parseBudgetDraft(draft).ok).toBe(false)
		expect(parseBudgetDraft('$.25')).toEqual({ ok: true, usd: 0.25 })
	})
	it('keeps the countdown and clock together without rounding into a warning', () => {
		const html = account({
			windows: [
				{ label: 'Session', usedFraction: 0.749, resetsAt: 3_600_000 + 75 * 60_000 },
				{ label: 'Weekly', usedFraction: 0.899 },
			],
		})
		expect(html).toMatch(/&lt;75%.*Resets in 1 h 15 min.*usage-clock.*\d\d:\d\d/)
		expect(html).toMatch(/Weekly.*Getting close.*&lt;90%/)
		expect(html).not.toContain('Almost used up')
	})
	it('names each warning and dates the whole reading once', () => {
		const html = account({
			asOf: 0,
			windows: [
				{ label: 'Session', usedFraction: 0.75 },
				{ label: 'Week', usedFraction: 0.9 },
				{ label: 'Other', usedFraction: 0.2, rejected: true },
			],
		})
		expect(html).toContain('usage-mark')
		expect(html).toContain('Getting close')
		expect(html).toContain('Almost used up')
		expect(html).toContain('Limit reached')
		expect(html.match(/as of 1 hour ago/g)).toHaveLength(1)
	})

	it('keeps an old balance readable without guessing a limit', () => {
		const html = account({ asOf: 0, credit: { currency: 'credits', remaining: 1240 } })
		expect(html).toContain('as of 1 hour ago')
		expect(html).toContain('1,240 credits')
		expect(html).not.toContain('limits-bar')
	})

	it('caps the track, keeps the amount over budget and qualifies incomplete spend', () => {
		const html = account({ spend: { usd: 15, days: 30, partial: true } }, { codex: 10 })
		expect(html).toContain('At least $15.00 of $10.00 budget')
		expect(html).toContain('Budget reached')
		expect(html).toContain('150%')
		expect(html).not.toContain('150%+')
		expect(html).toContain('Edit budget')
		expect(html).toContain('width:100%')
	})
})

function figures(tokens: number, costUsd: number | null): UsageFigures {
	return {
		tokens,
		costUsd,
		inputTokens: tokens,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		outputTokens: 0,
		unpricedTokens: costUsd === null ? tokens : 0,
	}
}

function results(amounts: (number | null)[], metric: 'cost' | 'tokens' = 'cost') {
	const known = amounts.filter((amount) => amount !== null)
	const sum = known.length ? known.reduce((a, b) => a + b, 0) : null
	const report: UsageReport = {
		window: { days: 7, from: '2026-12-01', to: '2026-12-07' },
		totals: {
			...figures(amounts.length * 100, sum),
			conversations: amounts.length,
			unpricedTokens: (amounts.length - known.length) * 100,
		},
		days: amounts.map((amount, i) => ({
			...figures(100, amount),
			date: `2026-12-0${i + 1}`,
			providers: [{ provider: 'google', ...figures(100, amount) }],
		})),
		groupBy: 'model',
		groups: amounts.map((amount, i) => ({
			...figures(100, amount),
			label: `Model ${i}`,
			key: String(i),
		})),
		pricesAsOf: null,
		unpricedModels: [],
	}
	return renderToStaticMarkup(
		createElement(UsageResults, { report, metric, groupBy: 'model', onGroup: () => {} }),
	)
}

describe('Usage overview', () => {
	it('keeps the report controls in place before the first reading arrives', () => {
		const html = renderToStaticMarkup(
			createElement(UsageSection, {
				control: {
					view: { providers: [] },
					now: () => 0,
					onOpen: () => {},
					onReport: async () => null,
					onBudget: () => {},
					budgets: {},
				},
			}),
		)
		expect(html).toMatch(/aria-label="Measure" disabled.*Cost.*Tokens/)
		expect(html).toMatch(/aria-label="Period" disabled.*7d.*30d.*90d.*1y/)
		expect(html).toContain('Reading usage')
		expect(html).not.toContain('$0.00')
	})
	it('has just one zero on the axis for small costs', () => {
		expect(niceTicks(0.26).ticks).toEqual([0.3, 0.2, 0.1, 0])
	})

	it('skips a flat, empty or single-reading plot', () => {
		expect(results([])).toContain('usage-empty')
		expect(results([])).not.toContain('About these estimates')
		for (const amounts of [[1], [0, 0], [1, 1, 1, 1, 1, 1, 1]]) {
			expect(results(amounts)).not.toContain('usage-plot')
		}
	})

	it('uses tokens throughout when no price is known', () => {
		const html = results([null, null])
		expect(html).toContain('usage-plot')
		expect(html).toContain('Tokens by day')
		expect(html).toContain('Token share')
		expect(html).not.toContain('Estimated cost')
		expect(html).not.toContain('About these estimates')
		expect(html).not.toContain('$0.00')
		expect(html).toContain('No prices available')
		expect(html).toContain('About these tokens')
		expect(html).not.toContain('Every model used in this period has a known price')
		expect(html).toContain('<th scope="row">')
		expect(html).toContain('50%')
		expect(results([null, null], 'tokens')).toContain('usage-plot')
	})

	it('gives dated bars accessible values and names the highest known cost', () => {
		const html = results([2, null, 3])
		expect(html.replace(/<[^>]*>/g, '')).toContain('At least $5.00')
		expect(html).toContain('Peak · Dec 3')
		expect(html.match(/type="radio"/g)).toHaveLength(7)
		expect(html).toContain('Dec 1, $2.00, Google $2.00')
		expect(html).toContain('Dec 2, Price not known')
		expect(html).toContain('Dec 4, No usage')
	})
})
