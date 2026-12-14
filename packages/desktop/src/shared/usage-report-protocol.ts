/**
 * What the Namzu host says the conversations on this machine cost, read before anything trusts it.
 * The desktop half of `packages/cli/src/commands/desktop-usage-report.ts`: the request is
 * `namzu/usage/report` with a period in days and a grouping.
 *
 * Money is an estimate at list prices. A cost that is `null` means no token of it has a known price,
 * and nothing here turns it into a zero.
 */
export const USAGE_REPORT_METHOD = 'namzu/usage/report'

export type UsageGroupBy = 'model' | 'conversation' | 'project' | 'day'
export const USAGE_GROUPS: readonly UsageGroupBy[] = ['model', 'conversation', 'project', 'day']
/** The periods the page offers, in days. */
export const USAGE_PERIODS: readonly number[] = [7, 30, 90, 365]

export interface UsageFigures {
	tokens: number
	inputTokens: number
	cacheReadTokens: number
	cacheWriteTokens: number
	outputTokens: number
	costUsd: number | null
	unpricedTokens: number
}

export interface UsageDayProvider extends UsageFigures {
	provider: string | null
}

export interface UsageDay extends UsageFigures {
	date: string
	providers: UsageDayProvider[]
}

export interface UsageGroup extends UsageFigures {
	key: string
	label: string
	provider?: string | null
}

export interface UsageUnpricedModel {
	provider: string | null
	model: string
	tokens: number
}

export interface UsageReport {
	window: { days: number; from: string; to: string }
	totals: UsageFigures & { conversations: number }
	days: UsageDay[]
	groupBy: UsageGroupBy
	groups: UsageGroup[]
	unpricedModels: UsageUnpricedModel[]
	pricesAsOf: string | null
}

const MAX_COUNT = 1e13
const MAX_ROWS = 1000
const MAX_TEXT = 4096
const DAY = /^\d{4}-\d{2}-\d{2}$/

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function count(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_COUNT
		? value
		: undefined
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT
		? value
		: undefined
}

function readFigures(raw: Record<string, unknown>): UsageFigures | undefined {
	const tokens = count(raw.tokens)
	const inputTokens = count(raw.inputTokens)
	const cacheReadTokens = count(raw.cacheReadTokens)
	const cacheWriteTokens = count(raw.cacheWriteTokens)
	const outputTokens = count(raw.outputTokens)
	const unpricedTokens = count(raw.unpricedTokens)
	if (
		tokens === undefined ||
		inputTokens === undefined ||
		cacheReadTokens === undefined ||
		cacheWriteTokens === undefined ||
		outputTokens === undefined ||
		unpricedTokens === undefined
	)
		return undefined
	let costUsd: number | null
	if (raw.costUsd === null) costUsd = null
	else {
		const cost = count(raw.costUsd)
		if (cost === undefined) return undefined
		costUsd = cost
	}
	return {
		tokens,
		inputTokens,
		cacheReadTokens,
		cacheWriteTokens,
		outputTokens,
		costUsd,
		unpricedTokens,
	}
}

function readProviderName(value: unknown): string | null | undefined {
	if (value === null) return null
	return text(value)
}

function readRows<T>(
	value: unknown,
	read: (raw: Record<string, unknown>) => T | undefined,
): T[] | undefined {
	if (!Array.isArray(value) || value.length > MAX_ROWS) return undefined
	const rows: T[] = []
	for (const entry of value) {
		if (!isRecord(entry)) return undefined
		const row = read(entry)
		if (row === undefined) return undefined
		rows.push(row)
	}
	return rows
}

/** The whole answer or nothing: a half-read report would show a wrong total as a right one. */
export function readUsageReport(value: unknown): UsageReport | undefined {
	if (!isRecord(value) || !isRecord(value.window) || !isRecord(value.totals)) return undefined
	const days = count(value.window.days)
	const from = value.window.from
	const to = value.window.to
	if (days === undefined || typeof from !== 'string' || !DAY.test(from)) return undefined
	if (typeof to !== 'string' || !DAY.test(to)) return undefined
	const totalFigures = readFigures(value.totals)
	const conversations = count(value.totals.conversations)
	if (totalFigures === undefined || conversations === undefined) return undefined
	const groupBy = USAGE_GROUPS.find((group) => group === value.groupBy)
	if (groupBy === undefined) return undefined
	const dayRows = readRows(value.days, (raw) => {
		const figures = readFigures(raw)
		if (figures === undefined || typeof raw.date !== 'string' || !DAY.test(raw.date))
			return undefined
		const providers = readRows(raw.providers, (p) => {
			const provider = readProviderName(p.provider)
			const f = readFigures(p)
			return provider === undefined || f === undefined ? undefined : { provider, ...f }
		})
		return providers === undefined ? undefined : { date: raw.date, ...figures, providers }
	})
	const groups = readRows(value.groups, (raw) => {
		const figures = readFigures(raw)
		const key = text(raw.key)
		const label = text(raw.label)
		if (figures === undefined || key === undefined || label === undefined) return undefined
		const provider = raw.provider === undefined ? undefined : readProviderName(raw.provider)
		return { key, label, ...(provider === undefined ? {} : { provider }), ...figures }
	})
	const unpricedModels = readRows(value.unpricedModels, (raw) => {
		const provider = readProviderName(raw.provider)
		const model = text(raw.model)
		const tokens = count(raw.tokens)
		return provider === undefined || model === undefined || tokens === undefined
			? undefined
			: { provider, model, tokens }
	})
	if (dayRows === undefined || groups === undefined || unpricedModels === undefined)
		return undefined
	const pricesAsOf =
		typeof value.pricesAsOf === 'string' && DAY.test(value.pricesAsOf) ? value.pricesAsOf : null
	return {
		window: { days, from, to },
		totals: { ...totalFigures, conversations },
		days: dayRows,
		groupBy,
		groups,
		unpricedModels,
		pricesAsOf,
	}
}
