import type { LimitsProviderNotice, LimitsUnavailableReason } from '../shared/limits-protocol.js'
import {
	type LimitRow,
	type UsageLimitsInput,
	type UsageLimitsModel,
	asOfText,
	limitTone,
	usageLimitsModel,
} from './usage-limits-model.js'
import { formatUsd } from './usage-report-model.js'

/** One provider in the Usage section: its limit rows, its plan when the vendor named one. */
export interface UsageSettingsSection {
	provider: string
	label: string
	/** The plan the vendor named; absent when it named none. */
	plan?: string
	rows: LimitRow[]
	asOf?: string
	credit?: LimitsProviderNotice['credit']
	spend?: LimitsProviderNotice['spend']
	/** Why this account's usage could not be read, when it could not. */
	unavailable?: LimitsUnavailableReason
	/** Present only where a spend estimate is shown, the one thing a budget can be set against. */
	budget?: { provider: string; usd?: number }
}

export interface UsageSettingsModel {
	/** Current provider first, then the host's order, even as limits reset. */
	sections: UsageSettingsSection[]
	/** The same reading the popover draws, so the two never disagree. */
	limits: UsageLimitsModel
}

export function usageSettingsModel(input: UsageLimitsInput): UsageSettingsModel {
	const limits = usageLimitsModel(input)
	const listed = usageLimitsModel({ ...input, includeUnavailable: true })
	return {
		limits,
		sections: listed.sections.map((section) => {
			const notice = input.view?.providers.find((item) => item.provider === section.provider)
			const spend = section.rows.find((row) => row.shape === 'spend')
			const dated = section.rows.some(
				(row) => row.shape === 'credit' || (row.shape === 'window' && row.asOf),
			)
			const age = dated ? asOfText(notice?.asOf, input.now) : undefined
			return {
				provider: section.provider,
				label: section.label,
				...(section.plan ? { plan: section.plan } : {}),
				rows: section.rows,
				...(age ? { asOf: age } : {}),
				...(notice?.credit ? { credit: notice.credit } : {}),
				...(notice?.spend ? { spend: notice.spend } : {}),
				...(section.unavailable ? { unavailable: section.unavailable } : {}),
				...(spend && spend.shape === 'spend'
					? {
							budget: {
								provider: spend.provider,
								...(spend.budgetUsd === undefined ? {} : { usd: spend.budgetUsd }),
							},
						}
					: {}),
			}
		}),
	}
}

function creditAmount(value: number, currency: string) {
	if (currency === 'USD') return formatUsd(value)
	return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`
}

function usedPercent(fraction: number, partial: boolean) {
	const percent = fraction * 100
	if (percent > 999) return '>999%'
	if (partial) return `≥${Math.floor(percent)}%`
	if (percent > 0 && percent < 1) return '<1%'
	const rounded = Math.round(percent)
	// A rounded number should never move a reading into a higher warning band.
	if ((fraction < 1 && rounded === 100) || limitTone(fraction) !== limitTone(rounded / 100)) {
		return `<${rounded}%`
	}
	return `${rounded}%`
}

/** A limit, its reading and its context. Only measured quantities have a track. */
export function readingFor(row: LimitRow, section: UsageSettingsSection) {
	let label: string
	let note: string | undefined
	let clock: string | undefined
	let value: string | undefined
	let fraction = row.fraction
	let partial = false
	if (row.shape === 'window') {
		label = row.label
		// Keep the countdown and the local clock together, letting each wrap as a unit.
		const reset = row.resetIn?.match(/^(.+) \((?:at )?(.+)\)$/)
		note = reset?.[1] ?? row.resetIn ?? row.reset
		clock = reset?.[2]
	} else if (row.shape === 'spend' && section.spend) {
		const { usd, days, partial: incomplete } = section.spend
		partial = incomplete
		const spent = `${partial ? 'At least' : 'About'} ${formatUsd(usd)}`
		if (row.budgetUsd !== undefined) {
			label = `${spent} of ${formatUsd(row.budgetUsd)} budget`
			fraction = usd / row.budgetUsd
		} else {
			label = 'Estimated spend'
			value = spent
		}
		note = `Last ${days} ${days === 1 ? 'day' : 'days'} at list prices`
	} else if (row.shape === 'credit' && section.credit) {
		const { currency, used, limit, remaining } = section.credit
		if (used !== undefined && limit !== undefined && limit > 0) {
			label = 'Credit limit'
			note = `${creditAmount(used, currency)} of ${creditAmount(limit, currency)}`
			fraction = used / limit
		} else {
			label = remaining !== undefined ? 'Balance' : 'Credit used'
			const amount = remaining ?? used
			if (amount !== undefined) value = creditAmount(amount, currency)
		}
	} else {
		label = row.text
	}
	let warning: string | undefined
	if (fraction !== undefined) {
		value = usedPercent(fraction, partial)
		if (fraction >= 1) warning = row.shape === 'spend' ? 'Budget reached' : 'Limit reached'
		else if (row.tone === 'full') warning = 'Almost used up'
		else if (row.tone === 'high') warning = 'Getting close'
	}
	return { label, note, clock, value, warning, fraction, partial }
}

/**
 * A typed budget: empty clears it, a positive number in dollars sets it, anything else is refused
 * (the field keeps what was typed and the stored value is untouched).
 */
export function parseBudgetDraft(
	draft: string,
): { ok: true; usd: number | undefined } | { ok: false } {
	if (draft.trim() === '') return { ok: true, usd: undefined }
	const amount = draft.trim().replace(/^\$/, '')
	if (!/^(?:\d+\.?\d*|\.\d+)$/.test(amount)) return { ok: false }
	const value = Number(amount)
	return Number.isFinite(value) && value > 0 && value < 1e9
		? { ok: true, usd: value }
		: { ok: false }
}
