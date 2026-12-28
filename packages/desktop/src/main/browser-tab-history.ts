/**
 * A tab's Back and Forward list: what of it is kept across a restart, and what is listed when a
 * button is held. Only cleaned addresses and titles are written, never what a page held.
 */

import { type AddressRules, addressText, restorableAddress } from './browser-address.js'

export interface TabHistory {
	entries: { url: string; title: string }[]
	/** The entry the tab shows. */
	index: number
}

/** How many entries each side of the shown one are kept and listed: all the engine itself keeps. */
const SIDE = 50
const MAX_URL = 4096
const MAX_TITLE = 200

/**
 * The part of a list worth writing down: cleaned addresses, without the neighbours that cleaning
 * made the same. Undefined when there is only the shown page, which the tab saves by itself.
 */
export function savedHistory(
	entries: readonly { url: string; title: string }[],
	active: number,
	rules: AddressRules,
): TabHistory | undefined {
	const kept: TabHistory['entries'] = []
	let index = -1
	const from = Math.max(0, active - SIDE)
	for (let at = from; at < Math.min(entries.length, active + SIDE + 1); at++) {
		const entry = entries[at]
		if (!entry || typeof entry.url !== 'string') continue
		const url = restorableAddress(entry.url, rules)
		if (!url || url.length > MAX_URL) {
			// The shown page cannot be written: nothing around it can stand in for it.
			if (at === active) return undefined
			continue
		}
		const title = typeof entry.title === 'string' ? entry.title.slice(0, MAX_TITLE) : ''
		if (kept.at(-1)?.url === url) {
			if (at === active) {
				index = kept.length - 1
				kept[index] = { url, title }
			}
			continue
		}
		if (at === active) index = kept.length
		kept.push({ url, title })
	}
	return index >= 0 && kept.length > 1 ? { entries: kept, index } : undefined
}

/** What was saved, checked again under the rules of today. */
export function readHistory(
	entries: unknown,
	index: unknown,
	rules: AddressRules,
): TabHistory | undefined {
	if (!Array.isArray(entries) || typeof index !== 'number' || !Number.isInteger(index))
		return undefined
	return savedHistory(
		entries.slice(0, SIDE * 2 + 1) as { url: string; title: string }[],
		index,
		rules,
	)
}

/** The entries behind (or ahead of) the shown one, the nearest first. */
export function historyItems(
	entries: readonly { url: string; title: string }[],
	active: number,
	direction: 'back' | 'forward',
): { index: number; title: string; url: string }[] {
	const items: { index: number; title: string; url: string }[] = []
	const step = direction === 'back' ? -1 : 1
	for (let at = active + step; at >= 0 && at < entries.length; at += step) {
		const entry = entries[at]
		if (!entry) continue
		items.push({ index: at, title: entry.title || addressText(entry.url), url: entry.url })
		if (items.length === SIDE) break
	}
	return items
}
