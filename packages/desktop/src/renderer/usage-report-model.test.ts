import { describe, expect, it } from 'vitest'
import type { UsageDay, UsageFigures, UsageReport } from '../shared/usage-report-protocol.js'
import {
	bucketOf,
	chartModel,
	costCell,
	formatAxis,
	formatShare,
	formatTokens,
	formatUsd,
	niceTicks,
	shareOf,
	sortedGroups,
} from './usage-report-model.js'

const figures = (over: Partial<UsageFigures> = {}): UsageFigures => ({
	tokens: 100,
	inputTokens: 80,
	cacheReadTokens: 0,
	cacheWriteTokens: 0,
	outputTokens: 20,
	costUsd: 1,
	unpricedTokens: 0,
	...over,
})

const day = (date: string, providers: [string | null, Partial<UsageFigures>][]): UsageDay => {
	const rows = providers.map(([provider, over]) => ({ provider, ...figures(over) }))
	return {
		date,
		...figures({
			tokens: rows.reduce((n, r) => n + r.tokens, 0),
			costUsd: rows.reduce((n, r) => n + (r.costUsd ?? 0), 0),
			unpricedTokens: rows.reduce((n, r) => n + r.unpricedTokens, 0),
		}),
		providers: rows,
	}
}

const report = (days: number, from: string, to: string, rows: UsageDay[]): UsageReport => ({
	window: { days, from, to },
	totals: { ...figures(), conversations: 1 },
	days: rows,
	groupBy: 'model',
	groups: [],
	unpricedModels: [],
	pricesAsOf: '2026-12-14',
})

describe('usage figures', () => {
	it('never turns an unknown price into a zero', () => {
		expect(costCell(figures({ costUsd: null, tokens: 5, unpricedTokens: 5 }))).toBe(
			'Price not known',
		)
		expect(costCell(figures({ costUsd: 0, unpricedTokens: 0 }))).toBe('$0.00')
		// Priced in part: the figure is the least it could be.
		expect(costCell(figures({ costUsd: 2.5, unpricedTokens: 10 }))).toBe('$2.50+')
	})

	it('formats dollars, tokens and shares plainly', () => {
		expect(formatUsd(0.004)).toBe('<$0.01')
		expect(formatUsd(1234.5)).toBe('$1,234.50')
		expect(formatTokens(999)).toBe('999')
		expect(formatTokens(1400000)).toBe('1.4M')
		expect(formatTokens(12500)).toBe('12.5K')
		expect(formatShare(null)).toBe('–')
		expect(formatShare(0.2)).toBe('<1%')
		expect(formatShare(49.6)).toBe('50%')
	})

	it('leaves an unknown price out of the shares and sorts it last', () => {
		const known = figures({ costUsd: 3 })
		const unknown = figures({ costUsd: null, unpricedTokens: 100 })
		const rows = [known, unknown]
		expect(shareOf(known, rows, 'cost')).toBe(100)
		expect(shareOf(unknown, rows, 'cost')).toBeNull()
		expect(shareOf(unknown, rows, 'tokens')).toBe(50)
		const sorted = sortedGroups(
			[
				{ key: 'u', label: 'u', ...unknown },
				{ key: 'k', label: 'k', ...known },
			],
			'cost',
		)
		expect(sorted.map((g) => g.key)).toEqual(['k', 'u'])
	})
})

describe('usage chart', () => {
	it('picks daily, weekly or monthly bars by the length of the period', () => {
		expect([7, 30, 90, 365].map(bucketOf)).toEqual(['day', 'day', 'week', 'month'])
	})

	it('draws a bar for every day, an empty one where nothing was used', () => {
		const model = chartModel(
			report(7, '2026-12-08', '2026-12-14', [day('2026-12-10', [['google', { costUsd: 2 }]])]),
			'cost',
		)
		expect(model.bars).toHaveLength(7)
		expect(model.bars.filter((b) => b.total > 0).map((b) => b.date)).toEqual(['2026-12-10'])
		expect(model.max).toBeGreaterThanOrEqual(2)
	})

	it('stacks a day by provider and gives the colours to the largest first', () => {
		const model = chartModel(
			report(7, '2026-12-08', '2026-12-14', [
				day('2026-12-10', [
					['openai', { costUsd: 1 }],
					['google', { costUsd: 4 }],
				]),
			]),
			'cost',
		)
		expect(model.legend.map((l) => [l.name, l.slot])).toEqual([
			['Google', 1],
			['OpenAI', 2],
		])
		const bar = model.bars.find((b) => b.date === '2026-12-10')
		expect(bar?.segments.map((s) => [s.slot, s.value])).toEqual([
			[1, 4],
			[2, 1],
		])
	})

	it('marks a cost bar that has tokens with no price, and draws no height for them', () => {
		const model = chartModel(
			report(7, '2026-12-08', '2026-12-14', [
				day('2026-12-10', [['zen', { costUsd: null, tokens: 50, unpricedTokens: 50 }]]),
			]),
			'cost',
		)
		const bar = model.bars.find((b) => b.date === '2026-12-10')
		expect(bar?.partial).toBe(true)
		expect(bar?.total).toBe(0)
		const tokens = chartModel(
			report(7, '2026-12-08', '2026-12-14', [
				day('2026-12-10', [['zen', { costUsd: null, tokens: 50, unpricedTokens: 50 }]]),
			]),
			'tokens',
		)
		expect(tokens.bars.find((b) => b.date === '2026-12-10')?.total).toBe(50)
	})

	it('gathers a long period into weeks and months', () => {
		const rows = [
			day('2026-10-01', [['google', { costUsd: 1 }]]),
			day('2026-12-14', [['google', { costUsd: 2 }]]),
		]
		const weekly = chartModel(report(90, '2026-09-16', '2026-12-14', rows), 'cost')
		expect(weekly.bucket).toBe('week')
		expect(weekly.bars).toHaveLength(13)
		expect(weekly.bars[0]?.title).toBe('Week of Sep 16')
		const monthly = chartModel(report(365, '2025-12-15', '2026-12-14', rows), 'cost')
		expect(monthly.bars).toHaveLength(13)
		expect(monthly.bars.at(-1)?.title).toBe('Dec 2026')
		expect(monthly.bars.map((b) => b.label)).toEqual([
			"Dec '25",
			'Jan',
			'Feb',
			'Mar',
			'Apr',
			'May',
			'Jun',
			'Jul',
			'Aug',
			'Sep',
			'Oct',
			'Nov',
			'Dec',
		])
		expect(monthly.bars.at(-1)?.total).toBe(2)
	})

	it('puts providers beyond the fifth together as Other', () => {
		const providers = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(
			(p, i) => [p, { costUsd: 10 - i }] as [string, Partial<UsageFigures>],
		)
		const model = chartModel(
			report(7, '2026-12-08', '2026-12-14', [day('2026-12-10', providers)]),
			'cost',
		)
		expect(model.legend).toHaveLength(6)
		expect(model.legend.at(-1)?.name).toBe('Other')
		const bar = model.bars.find((b) => b.date === '2026-12-10')
		expect(bar?.segments.at(-1)?.value).toBe(5 + 4)
	})

	it('picks gridlines at round values and writes cents when any line has them', () => {
		expect(niceTicks(1.5)).toEqual({ top: 1.5, ticks: [1.5, 1, 0.5, 0] })
		expect(niceTicks(0)).toEqual({ top: 1, ticks: [1, 0] })
		expect(formatAxis(1.5, 'cost', true)).toBe('$1.50')
		expect(formatAxis(2000, 'cost')).toBe('$2K')
		expect(formatAxis(1500, 'tokens')).toBe('1.5K')
	})
})
