import { describe, expect, it } from 'vitest'
import { readUsageReport } from './usage-report-protocol.js'

const figures = {
	tokens: 10,
	inputTokens: 8,
	cacheReadTokens: 0,
	cacheWriteTokens: 0,
	outputTokens: 2,
	costUsd: 0.5,
	unpricedTokens: 0,
}

const good = () => ({
	window: { days: 30, from: '2026-11-15', to: '2026-12-14' },
	totals: { ...figures, conversations: 1 },
	days: [{ date: '2026-12-14', ...figures, providers: [{ provider: 'google', ...figures }] }],
	groupBy: 'model',
	groups: [{ key: 'k', label: 'gemini-4-neon', provider: 'google', ...figures }],
	unpricedModels: [{ provider: 'zen', model: 'm', tokens: 4 }],
	pricesAsOf: '2026-12-14',
})

describe('readUsageReport', () => {
	it('reads a good report', () => {
		const report = readUsageReport(good())
		expect(report?.totals.conversations).toBe(1)
		expect(report?.groups[0]?.provider).toBe('google')
		expect(report?.pricesAsOf).toBe('2026-12-14')
	})

	it('keeps a cost of null as null', () => {
		const value = good()
		value.groups[0] = { ...value.groups[0], costUsd: null } as never
		expect(readUsageReport(value)?.groups[0]?.costUsd).toBeNull()
	})

	it('refuses the whole report when one figure is damaged, never half of it', () => {
		const negative = good()
		negative.totals.tokens = -1
		expect(readUsageReport(negative)).toBeUndefined()
		const text = good()
		;(text.days[0] as { date: string }).date = 'yesterday'
		expect(readUsageReport(text)).toBeUndefined()
		const missing = good()
		;(missing.groups[0] as { costUsd?: unknown }).costUsd = undefined
		expect(readUsageReport(missing)).toBeUndefined()
		expect(readUsageReport({ ...good(), groupBy: 'agent' })).toBeUndefined()
		expect(readUsageReport(null)).toBeUndefined()
		expect(readUsageReport([])).toBeUndefined()
	})

	it('drops a price date that is not a date', () => {
		expect(readUsageReport({ ...good(), pricesAsOf: 'soon' })?.pricesAsOf).toBeNull()
	})
})
