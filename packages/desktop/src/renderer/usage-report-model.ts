import type {
	UsageDay,
	UsageFigures,
	UsageGroup,
	UsageReport,
} from '../shared/usage-report-protocol.js'
import { providerName } from './friendly-errors.js'

export type UsageMetric = 'cost' | 'tokens'

/** The words a period button and the sentence about it use. */
export const PERIOD_LABELS: Readonly<Record<number, string>> = {
	7: '7d',
	30: '30d',
	90: '90d',
	365: '1y',
}

/** Dollars as a person reads them; a sum smaller than a cent says so instead of showing 0. */
export function formatUsd(usd: number): string {
	if (usd === 0) return '$0.00'
	if (usd < 0.01) return '<$0.01'
	return usd.toLocaleString('en-US', {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
	})
}

export function formatTokens(count: number): string {
	if (count < 1000) return String(Math.round(count))
	const units: [number, string][] = [
		[1e9, 'B'],
		[1e6, 'M'],
		[1e3, 'K'],
	]
	for (const [size, suffix] of units) {
		if (count >= size) {
			const value = count / size
			return `${value >= 100 ? Math.round(value) : Number(value.toPrecision(3))}${suffix}`
		}
	}
	return String(count)
}

/**
 * A cost cell. A cost that is not known is the words "Price not known" and never a zero; a cost
 * that is known for only some of the tokens carries a plus, because it is the least it could be.
 */
export function costCell(figures: Pick<UsageFigures, 'costUsd' | 'unpricedTokens'>): string {
	if (figures.costUsd === null) return 'Price not known'
	return `${formatUsd(figures.costUsd)}${figures.unpricedTokens > 0 ? '+' : ''}`
}

/** What the chart and the shares measure: dollars for the cost view, tokens for the other. */
export function measure(figures: UsageFigures, metric: UsageMetric): number {
	return metric === 'cost' ? (figures.costUsd ?? 0) : figures.tokens
}

export function metricCell(figures: UsageFigures, metric: UsageMetric): string {
	return metric === 'cost' ? costCell(figures) : formatTokens(figures.tokens)
}

/** The host can limit a list of groups. Use the report total even when only some rows are visible. */
export function shareOf(
	figures: UsageFigures,
	all: readonly UsageFigures[] | number,
	metric: UsageMetric,
): number | null {
	if (metric === 'cost' && figures.costUsd === null) return null
	const total =
		typeof all === 'number' ? all : all.reduce((sum, row) => sum + measure(row, metric), 0)
	if (total <= 0) return null
	return (measure(figures, metric) / total) * 100
}

export function formatShare(percent: number | null): string {
	if (percent === null) return '–'
	if (percent > 0 && percent < 1) return '<1%'
	return `${Math.round(percent)}%`
}

/** The name a person knows a provider by; an unknown route is said to be unknown. */
export function providerLabel(provider: string | null): string {
	return provider === null ? 'Other' : providerName(provider)
}

export function periodSentence(days: number): string {
	if (days === 365) return 'the last year'
	return `the last ${days} days`
}

// --- the chart -------------------------------------------------------------------------------

/** How many providers to name separately in the detail for a day. */
export const PROVIDER_SLOTS = 5

export interface ChartSegment {
	provider: string | null
	/** 1 to PROVIDER_SLOTS, or PROVIDER_SLOTS + 1 for every provider beyond them. */
	slot: number
	value: number
	partial: boolean
}

export interface ChartBar {
	/** First day of the bucket, `YYYY-MM-DD`. */
	date: string
	/** What the axis calls it. */
	label: string
	/** The bucket in words, for the tooltip and the screen reader. */
	title: string
	total: number
	segments: ChartSegment[]
	/** Some tokens in the bucket have no known price, so a cost bar is a floor. */
	partial: boolean
	figures: UsageFigures
}

export interface ChartModel {
	bars: ChartBar[]
	max: number
	/** Rounded gridline values from the top down, ending at 0. */
	ticks: number[]
	/** The providers in the legend, largest first. */
	legend: { provider: string | null; slot: number; name: string }[]
	bucket: 'day' | 'week' | 'month'
}

const MS_DAY = 86_400_000

function dayNumber(day: string): number {
	const [y, m, d] = day.split('-').map(Number) as [number, number, number]
	return Date.UTC(y, m - 1, d) / MS_DAY
}

function dayOf(number: number): string {
	return new Date(number * MS_DAY).toISOString().slice(0, 10)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function shortDay(day: string): string {
	const [, m, d] = day.split('-').map(Number) as [number, number, number]
	return `${MONTHS[m - 1]} ${d}`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** A day in the breakdown, said as the chart says it; a day of an earlier year carries its year. */
export function dayLabel(day: string, to: string): string {
	return `${shortDay(day)}${day.slice(0, 4) === to.slice(0, 4) ? '' : ` '${day.slice(2, 4)}`}`
}

function monthKey(day: string): string {
	return day.slice(0, 7)
}

export function bucketOf(days: number): 'day' | 'week' | 'month' {
	return days <= 45 ? 'day' : days <= 120 ? 'week' : 'month'
}

/** Nice gridline values: a step of 1, 2 or 5 times a power of ten, at most four lines. */
export function niceTicks(max: number): { top: number; ticks: number[] } {
	if (!(max > 0)) return { top: 1, ticks: [1, 0] }
	const rough = max / 3
	const power = 10 ** Math.floor(Math.log10(rough))
	const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power
	// Multiples of the step avoid a second near-zero tick after repeated subtraction.
	const intervals = Math.ceil(max / step)
	const top = intervals * step
	const ticks = Array.from({ length: intervals + 1 }, (_, i) =>
		Number(((intervals - i) * step).toPrecision(12)),
	)
	return { top, ticks }
}

/**
 * The bars of the chart: one per day for a short period, one per week or month for a long one, each
 * stacked by provider. Every day of the window is a bar, a day with nothing is an empty one.
 */
export function chartModel(report: UsageReport, metric: UsageMetric): ChartModel {
	const bucket = bucketOf(report.window.days)
	const byDate = new Map<string, UsageDay>(report.days.map((d) => [d.date, d]))
	const first = dayNumber(report.window.from)
	const last = dayNumber(report.window.to)
	// Keep the provider order stable when moving between dates.
	const weight = new Map<string | null, number>()
	for (const day of report.days)
		for (const p of day.providers)
			weight.set(p.provider, (weight.get(p.provider) ?? 0) + measure(p, metric) + p.tokens * 1e-9)
	const order = [...weight.keys()].sort(
		(a, b) =>
			(weight.get(b) ?? 0) - (weight.get(a) ?? 0) ||
			providerLabel(a).localeCompare(providerLabel(b)),
	)
	const slotOf = (provider: string | null): number => {
		const index = order.indexOf(provider)
		return index < PROVIDER_SLOTS ? index + 1 : PROVIDER_SLOTS + 1
	}

	const groups = new Map<string, number[]>()
	for (let n = first; n <= last; n += 1) {
		const day = dayOf(n)
		const key =
			bucket === 'day'
				? day
				: bucket === 'week'
					? dayOf(first + Math.floor((n - first) / 7) * 7)
					: monthKey(day)
		const list = groups.get(key)
		if (list) list.push(n)
		else groups.set(key, [n])
	}

	const bars: ChartBar[] = []
	for (const [key, numbers] of groups) {
		const members = numbers
			.map((n) => byDate.get(dayOf(n)))
			.filter((d): d is UsageDay => d !== undefined)
		const slots = new Map<number, ChartSegment>()
		const figures: UsageFigures = {
			tokens: 0,
			inputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			outputTokens: 0,
			costUsd: null,
			unpricedTokens: 0,
		}
		for (const day of members) {
			figures.tokens += day.tokens
			figures.unpricedTokens += day.unpricedTokens
			if (day.costUsd !== null) figures.costUsd = (figures.costUsd ?? 0) + day.costUsd
			for (const p of day.providers) {
				const slot = slotOf(p.provider)
				const segment = slots.get(slot) ?? {
					provider: slot > PROVIDER_SLOTS ? null : p.provider,
					slot,
					value: 0,
					partial: false,
				}
				segment.value += measure(p, metric)
				if (metric === 'cost' && p.unpricedTokens > 0) segment.partial = true
				slots.set(slot, segment)
			}
		}
		const segments = [...slots.values()].filter((s) => s.value > 0).sort((a, b) => a.slot - b.slot)
		const total = measure(figures, metric)
		const start = key.length === 7 ? `${key}-01` : key
		// A year-long window holds the same month twice (Dec, then Dec a year on), so the older one carries its year.
		const label =
			bucket === 'month'
				? `${MONTHS[Number(key.slice(5)) - 1]}${key.slice(0, 4) === report.window.to.slice(0, 4) ? '' : ` '${key.slice(2, 4)}`}`
				: shortDay(start)
		const title =
			bucket === 'day'
				? shortDay(start)
				: bucket === 'week'
					? `Week of ${shortDay(start)}`
					: `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`
		bars.push({
			date: start,
			label,
			title,
			total,
			segments,
			partial: metric === 'cost' && figures.unpricedTokens > 0,
			figures,
		})
	}
	const { top, ticks } = niceTicks(Math.max(0, ...bars.map((b) => b.total)))
	const named = order.slice(0, PROVIDER_SLOTS).map((provider, i) => ({
		provider,
		slot: i + 1,
		name: providerLabel(provider),
	}))
	if (order.length > PROVIDER_SLOTS)
		named.push({ provider: null, slot: PROVIDER_SLOTS + 1, name: 'Other' })
	return {
		bars,
		max: top,
		ticks: metric === 'tokens' ? ticks.filter(Number.isInteger) : ticks,
		legend: named,
		bucket,
	}
}

/**
 * What to write under each bar, in bar order. Months and a week of days are all named; a longer run
 * of days or weeks gets about five evenly spaced dates.
 */
export function axisLabels(bars: ChartBar[], bucket: ChartModel['bucket']): (string | undefined)[] {
	const every = bucket === 'month' || bars.length <= 7
	const marks = new Set(
		Array.from({ length: 5 }, (_, i) => Math.round((i * (bars.length - 1)) / 4)),
	)
	return bars.map((bar, index) => {
		if (!every) return marks.has(index) ? bar.label : undefined
		return bucket === 'day' ? WEEKDAYS[new Date(bar.date).getUTCDay()] : bar.label
	})
}

/** A single reading, an empty series or a flat line adds nothing to the total. */
export function chartPeak(bars: ChartBar[]): ChartBar | undefined {
	const active = bars.filter((bar) => bar.figures.tokens > 0)
	if (active.length < 2) return undefined
	const peak = active.reduce((best, bar) => (bar.total > best.total ? bar : best))
	return peak.total > 0 && bars.some((bar) => bar.total !== peak.total) ? peak : undefined
}

/** An axis label; when any line carries cents every line does, so the column reads evenly. */
export function formatAxis(value: number, metric: UsageMetric, cents = false): string {
	if (metric === 'tokens') return formatTokens(value)
	if (value >= 1000) return `$${formatTokens(value)}`
	return cents ? `$${value.toFixed(2)}` : `$${Number(value.toPrecision(3))}`
}

export const GROUP_LABELS = {
	model: 'Model',
	conversation: 'Conversation',
	project: 'Project',
	day: 'Day',
} as const

/** The rows of the breakdown, largest first by what the page measures, unknown prices last. */
export function sortedGroups(groups: readonly UsageGroup[], metric: UsageMetric): UsageGroup[] {
	return [...groups].sort(
		(a, b) =>
			(a.costUsd === null && metric === 'cost' ? 1 : 0) -
				(b.costUsd === null && metric === 'cost' ? 1 : 0) ||
			measure(b, metric) - measure(a, metric) ||
			b.tokens - a.tokens,
	)
}
