import { describe, expect, it } from 'vitest'
import { SLOT_MS } from '../../integrations/spend/day.js'
import type { SpendRow } from '../../integrations/spend/fold.js'
import type { Ledger } from '../../integrations/spend/ledger.js'
import { buildUsageReport, readUsageRequest } from '../desktop-usage-report.js'

const NOON = Date.UTC(2026, 11, 10, 12, 0, 0)
const clock = { nowMs: () => NOON, timeZone: 'UTC' }

/** slot, kind, model, tokens, fresh, unsplit, read, write, output, cost, unpriced */
function row(model: number, tokens: number, cost: number, unpriced: number, daysAgo = 0): SpendRow {
	return [
		Math.floor((NOON - daysAgo * 86_400_000) / SLOT_MS),
		0,
		model,
		tokens,
		tokens - 10,
		0,
		0,
		0,
		10,
		cost,
		unpriced,
	] as unknown as SpendRow
}

function ledgerOf(): Ledger {
	return {
		models: {
			list: [
				{ provider: 'google', model: 'gemini-4-neon' },
				{ provider: 'zen', model: 'made-up-model' },
			],
		},
		projects: new Map([['proj-a', '/work/a']]),
		sessions: new Map([
			[
				'projects/proj-a/conv-1.jsonl',
				{ slug: 'proj-a', rows: [row(0, 1000, 0.5, 0), row(1, 400, 0, 400, 2)], open: [] },
			],
			[
				'projects/proj-a/conv-2.jsonl',
				{ slug: 'proj-a', rows: [row(0, 200, 0.1, 0, 40)], open: [] },
			],
		]),
	} as unknown as Ledger
}

describe('namzu/usage/report', () => {
	it('reads only a known period and grouping', () => {
		expect(readUsageRequest(undefined)).toEqual({ days: 30, groupBy: 'model' })
		expect(readUsageRequest({ days: 7, groupBy: 'conversation' })).toEqual({
			days: 7,
			groupBy: 'conversation',
		})
		expect(readUsageRequest({ days: 0 })).toBeUndefined()
		expect(readUsageRequest({ days: 7, groupBy: 'agent' })).toBeUndefined()
		expect(readUsageRequest({ days: 7, extra: 1 })).toBeUndefined()
		expect(readUsageRequest([])).toBeUndefined()
	})

	it('keeps an unknown price unknown and counts what it can', async () => {
		const report = await buildUsageReport(
			{ days: 30, groupBy: 'model' },
			{ home: '/none', clock, ledger: ledgerOf() },
		)
		expect(report.totals.tokens).toBe(1400)
		expect(report.totals.costUsd).toBeCloseTo(0.5)
		expect(report.totals.unpricedTokens).toBe(400)
		const unknown = report.groups.find((g) => g.label === 'made-up-model')
		expect(unknown?.costUsd).toBeNull()
		expect(report.groups.find((g) => g.label === 'gemini-4-neon')?.costUsd).toBeCloseTo(0.5)
		expect(report.unpricedModels).toEqual([
			{ provider: 'zen', model: 'made-up-model', tokens: 400 },
		])
	})

	it('cuts by period: a row older than the window is not counted', async () => {
		const week = await buildUsageReport(
			{ days: 7, groupBy: 'day' },
			{ home: '/none', clock, ledger: ledgerOf() },
		)
		expect(week.totals.tokens).toBe(1400)
		expect(week.groups.map((g) => g.key)).toEqual(['2026-12-10', '2026-12-08'])
		const day = await buildUsageReport(
			{ days: 1, groupBy: 'day' },
			{ home: '/none', clock, ledger: ledgerOf() },
		)
		expect(day.totals.tokens).toBe(1000)
	})

	it('lists every conversation, each with its own total, and projects by folder', async () => {
		const byConversation = await buildUsageReport(
			{ days: 90, groupBy: 'conversation' },
			{ home: '/none', clock, ledger: ledgerOf() },
		)
		expect(byConversation.groups.map((g) => [g.key, g.tokens])).toEqual([
			['conv-1', 1400],
			['conv-2', 200],
		])
		expect(byConversation.totals.conversations).toBe(2)
		const byProject = await buildUsageReport(
			{ days: 90, groupBy: 'project' },
			{ home: '/none', clock, ledger: ledgerOf() },
		)
		expect(byProject.groups[0]?.label).toBe('/work/a')
	})

	it('stacks each day by provider and dates the prices from the catalogue', async () => {
		const report = await buildUsageReport(
			{ days: 30, groupBy: 'model' },
			{ home: '/none', clock, ledger: ledgerOf() },
		)
		const first = report.days.find((d) => d.date === '2026-12-10')
		expect(first?.providers.map((p) => p.provider)).toEqual(['google'])
		expect(report.pricesAsOf).toBe('2026-12-14')
	})
})
