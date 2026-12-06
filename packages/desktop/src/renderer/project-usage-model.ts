import {
	type ProjectUsageTokens,
	type ProjectUsageView,
	sharesOf,
	totalTokens,
} from '../shared/project-usage-protocol.js'
import { relativeTimeLabel } from './time-format.js'

/** `203.9K`, `1.2M`, `417`: a count a person reads at a glance. */
export function formatTokens(count: number): string {
	if (!Number.isFinite(count) || count <= 0) return '0'
	if (count < 1000) return String(Math.round(count))
	if (count < 1_000_000) return `${(Math.round(count / 100) / 10).toFixed(1)}K`
	if (count < 1_000_000_000) return `${(Math.round(count / 100_000) / 10).toFixed(1)}M`
	return `${(Math.round(count / 100_000_000) / 10).toFixed(1)}B`
}

export const SEGMENTS: readonly { key: keyof ProjectUsageTokens; label: string }[] = [
	{ key: 'input', label: 'Input' },
	{ key: 'output', label: 'Output' },
	{ key: 'cacheWrite', label: 'Cache write' },
	{ key: 'cacheRead', label: 'Cache read' },
]

export interface UsageSegment {
	key: keyof ProjectUsageTokens
	label: string
	value: number
	text: string
	/** Width of the bar piece in percent, never below a sliver for a non-zero value. */
	width: number
}

export interface UsageRowModel {
	id: string
	title: string
	made: string
	tokens: string
	share: string
}

export interface ProjectUsageModel {
	total: number
	totalText: string
	segments: UsageSegment[]
	rows: UsageRowModel[]
	empty: boolean
	/** The sentence about conversations whose figures are not recorded, or none. */
	unreadableNote?: string
}

/** What the Usage page draws, from the host's answer. Pure. */
export function projectUsageModel(
	view: ProjectUsageView,
	now: number = Date.now(),
): ProjectUsageModel {
	const total = totalTokens(view.totals)
	const MIN_WIDTH = 0.8
	const raw = SEGMENTS.map(({ key }) => (total > 0 ? (view.totals[key] / total) * 100 : 0))
	const widths = raw.map((w) => (w > 0 ? Math.max(MIN_WIDTH, w) : 0))
	const sum = widths.reduce((a, b) => a + b, 0)
	const segments = SEGMENTS.map(({ key, label }, index) => ({
		key,
		label,
		value: view.totals[key],
		text: formatTokens(view.totals[key]),
		width: sum > 0 ? ((widths[index] ?? 0) / sum) * 100 : 0,
	}))
	const shares = sharesOf(view.rows.map((row) => row.tokens))
	const rows = view.rows.map((row, index) => ({
		id: row.conversationId,
		title: row.title.trim() === '' ? 'Untitled conversation' : row.title,
		made: row.made ? relativeTimeLabel(Date.parse(row.made), now) : '',
		tokens: formatTokens(row.tokens),
		share: `${shares[index] ?? 0}%`,
	}))
	const n = view.unreadable
	return {
		total,
		totalText: formatTokens(total),
		segments,
		rows,
		empty: total === 0 && rows.length === 0,
		...(n > 0
			? {
					unreadableNote: `${n === 1 ? 'An older conversation has' : `${n} older conversations have`} no recorded usage, so the totals leave ${n === 1 ? 'it' : 'them'} out.`,
				}
			: {}),
	}
}
