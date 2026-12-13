import { VENDOR_RATES } from '@namzu/sdk'
import { MAX_SPEND_DAYS, type SpendClock } from '../integrations/spend/day.js'
import { type Ledger, refreshLedger } from '../integrations/spend/ledger.js'
import { type SpendTotals, buildSpendReport } from '../integrations/spend/report.js'

/**
 * What the Settings Usage page reads: spend by day, by model, by conversation and by project, from
 * the same record `namzu cost` reads. The desktop half is
 * `packages/desktop/src/shared/usage-report-protocol.ts`.
 *
 * Money is an estimate at list prices. A figure with no known price is `null`, never zero: a group
 * whose tokens are all unpriced has `costUsd: null`, and a group priced in part carries
 * `unpricedTokens` so the page can say its figure is a floor.
 */
export const USAGE_REPORT_METHOD = 'namzu/usage/report'
export const USAGE_REPORT_VERSION = 1

export type UsageGroupBy = 'model' | 'conversation' | 'project' | 'day'
export const USAGE_GROUPS: readonly UsageGroupBy[] = ['model', 'conversation', 'project', 'day']
/** The periods the page offers, in days. */
export const USAGE_PERIODS: readonly number[] = [7, 30, 90, 365]
/** Rows of one breakdown the host sends. */
export const USAGE_GROUP_LIMIT = 200

export interface UsageFigures {
	/** Every token the calls used. */
	readonly tokens: number
	readonly inputTokens: number
	readonly cacheReadTokens: number
	readonly cacheWriteTokens: number
	readonly outputTokens: number
	/** Estimated dollars at list prices, or `null` when no token of it has a known price. */
	readonly costUsd: number | null
	/** Tokens with no known price; they are in `tokens` and not in `costUsd`. */
	readonly unpricedTokens: number
}

export interface UsageDayProvider extends UsageFigures {
	readonly provider: string | null
}

export interface UsageDay extends UsageFigures {
	readonly date: string
	readonly providers: readonly UsageDayProvider[]
}

export interface UsageGroup extends UsageFigures {
	readonly key: string
	/** Model name, project folder or day; a conversation shows its id until the app names it. */
	readonly label: string
	readonly provider?: string | null
}

export interface UsageUnpricedModel {
	readonly provider: string | null
	readonly model: string
	readonly tokens: number
}

export interface UsageReport {
	readonly version: typeof USAGE_REPORT_VERSION
	readonly estimate: true
	readonly window: { readonly days: number; readonly from: string; readonly to: string }
	readonly totals: UsageFigures & { readonly conversations: number }
	readonly days: readonly UsageDay[]
	readonly groupBy: UsageGroupBy
	readonly groups: readonly UsageGroup[]
	/** Models whose price is not known, with the tokens that ran on them. */
	readonly unpricedModels: readonly UsageUnpricedModel[]
	/** The oldest day a price page was read among the routes priced here, or null when none was. */
	readonly pricesAsOf: string | null
}

export interface UsageReportDeps {
	readonly home: string
	readonly clock: SpendClock
	/** Test seam: the ledger is read from the home when absent. */
	readonly ledger?: Ledger
}

export function readUsageRequest(
	params: unknown,
): { days: number; groupBy: UsageGroupBy } | undefined {
	if (params === undefined || params === null) return { days: 30, groupBy: 'model' }
	if (typeof params !== 'object' || Array.isArray(params)) return undefined
	const raw = params as Record<string, unknown>
	if (Object.keys(raw).some((key) => key !== 'days' && key !== 'groupBy')) return undefined
	const days = raw.days === undefined ? 30 : raw.days
	if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_SPEND_DAYS)
		return undefined
	const groupBy = raw.groupBy === undefined ? 'model' : raw.groupBy
	if (!USAGE_GROUPS.includes(groupBy as UsageGroupBy)) return undefined
	return { days, groupBy: groupBy as UsageGroupBy }
}

function figures(totals: SpendTotals): UsageFigures {
	const priced = totals.tokens - totals.unpricedTokens
	return {
		tokens: totals.tokens,
		inputTokens: totals.freshInputTokens + totals.unsplitInputTokens,
		cacheReadTokens: totals.cacheReadTokens,
		cacheWriteTokens: totals.cacheWriteTokens,
		outputTokens: totals.outputTokens,
		costUsd: totals.tokens > 0 && priced <= 0 ? null : totals.estimatedCostUsd,
		unpricedTokens: totals.unpricedTokens,
	}
}

function pricesAsOf(providers: Iterable<string | null>): string | null {
	const read = new Map(VENDOR_RATES.map((v) => [v.providerId, v.verified]))
	let oldest: string | null = null
	for (const provider of new Set(providers)) {
		if (provider === null) continue
		const day = read.get(provider)
		if (day !== undefined && (oldest === null || day < oldest)) oldest = day
	}
	return oldest
}

function mergeInto(into: SpendTotals, from: SpendTotals): void {
	into.tokens += from.tokens
	into.freshInputTokens += from.freshInputTokens
	into.unsplitInputTokens += from.unsplitInputTokens
	into.cacheReadTokens += from.cacheReadTokens
	into.cacheWriteTokens += from.cacheWriteTokens
	into.outputTokens += from.outputTokens
	into.estimatedCostUsd += from.estimatedCostUsd
	into.unpricedTokens += from.unpricedTokens
}

const blank = (): SpendTotals => ({
	tokens: 0,
	freshInputTokens: 0,
	unsplitInputTokens: 0,
	cacheReadTokens: 0,
	cacheWriteTokens: 0,
	outputTokens: 0,
	estimatedCostUsd: 0,
	unpricedTokens: 0,
})

export async function buildUsageReport(
	request: { days: number; groupBy: UsageGroupBy },
	deps: UsageReportDeps,
): Promise<UsageReport> {
	const ledger = deps.ledger ?? (await refreshLedger({ home: deps.home })).ledger
	const report = buildSpendReport({
		ledger,
		clock: deps.clock,
		days: request.days,
		conversationLimit: USAGE_GROUP_LIMIT,
	})

	const days: UsageDay[] = report.days.map((day) => {
		const byProvider = new Map<string | null, SpendTotals>()
		for (const model of day.models) {
			let slot = byProvider.get(model.provider)
			if (slot === undefined) {
				slot = blank()
				byProvider.set(model.provider, slot)
			}
			mergeInto(slot, model)
		}
		return {
			date: day.date,
			...figures(day),
			providers: [...byProvider.entries()]
				.map(([provider, totals]) => ({ provider, ...figures(totals) }))
				.sort((a, b) => (a.provider ?? '').localeCompare(b.provider ?? '')),
		}
	})

	let groups: UsageGroup[]
	switch (request.groupBy) {
		case 'model':
			groups = report.models.map((m) => ({
				key: `${m.provider ?? ''}\u0000${m.model}`,
				label: m.model,
				provider: m.provider,
				...figures(m),
			}))
			break
		case 'conversation':
			groups = report.topConversations.map((c) => ({ key: c.id, label: c.id, ...figures(c) }))
			break
		case 'project':
			groups = report.projects.map((p) => ({ key: p.slug, label: p.path ?? p.slug, ...figures(p) }))
			break
		default:
			groups = [...report.days]
				.reverse()
				.map((d) => ({ key: d.date, label: d.date, ...figures(d) }))
	}

	const unpriced = new Map<string, UsageUnpricedModel>()
	for (const model of report.models) {
		if (model.unpricedTokens === 0) continue
		unpriced.set(`${model.provider ?? ''}\u0000${model.model}`, {
			provider: model.provider,
			model: model.model,
			tokens: model.unpricedTokens,
		})
	}

	return {
		version: USAGE_REPORT_VERSION,
		estimate: true,
		window: { days: report.window.days, from: report.window.from, to: report.window.to },
		totals: { ...figures(report.totals), conversations: report.totals.conversations },
		days,
		groupBy: request.groupBy,
		groups: groups.slice(0, USAGE_GROUP_LIMIT),
		unpricedModels: [...unpriced.values()],
		pricesAsOf: pricesAsOf(
			report.models
				.filter((m) => m.billing === 'per-token' && m.unpricedTokens < m.tokens)
				.map((m) => m.provider),
		),
	}
}
