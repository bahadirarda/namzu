/**
 * Searching this conversation's earlier messages from the message box. The search shows its match
 * in the box itself, so what is there is what would be sent, and keeps the draft it began over until
 * a match is kept or the search is cancelled.
 *
 * Kept free of React: the box asks what one key does and applies the answer.
 */

import { authoredText } from '../shared/composed-message.js'
import { readShellRecord } from '../shared/shell-record.js'

export interface MessageSearch {
	/** Earlier messages, newest first, each once. */
	readonly entries: readonly string[]
	readonly query: string
	/** The entry the box shows; -1 while it still shows the draft. */
	readonly at: number
	/** Nothing further matches: the box keeps what it showed. */
	readonly failed: boolean
	/** What was in the box when the search began, and what was selected there. */
	readonly draft: string
	readonly selection: readonly [number, number]
}

/**
 * What the person sent, newest first, each message once: their own words, without the blocks a
 * message carries behind them, so the box shows exactly the match.
 */
export function searchEntries(
	messages: readonly { role: 'user' | 'assistant'; text: string }[],
): string[] {
	const entries = new Set<string>()
	for (let at = messages.length - 1; at >= 0; at--) {
		const message = messages[at]
		// A command is walked back to with the arrows; what it printed is not searched.
		if (message?.role !== 'user' || readShellRecord(message.text)) continue
		const words = authoredText(message.text)
		if (words.trim().length > 0) entries.add(words)
	}
	return [...entries]
}

export function beginSearch(
	entries: readonly string[],
	draft: string,
	selection: readonly [number, number],
): MessageSearch {
	return { entries, query: '', at: -1, failed: false, draft, selection }
}

/** What the box shows because of the search. */
export function searchText(search: MessageSearch): string {
	return search.at < 0 ? search.draft : (search.entries[search.at] ?? search.draft)
}

/**
 * The first entry that holds `query`, whatever its case, from `from` going older (1) or newer (-1).
 * An empty query shows the draft again.
 */
function look(search: MessageSearch, query: string, from: number, step: 1 | -1): MessageSearch {
	if (query === '') return { ...search, query, at: -1, failed: false }
	const wanted = query.toLowerCase()
	for (let at = from; at >= 0 && at < search.entries.length; at += step)
		if (search.entries[at]?.toLowerCase().includes(wanted))
			return { ...search, query, at, failed: false }
	return { ...search, query, failed: true }
}

/** The fields of a key press the search reads. */
export interface SearchKeyPress {
	key: string
	ctrlKey: boolean
	metaKey: boolean
	altKey: boolean
	composing: boolean
}

export type SearchKey =
	/** The search goes on, showing this. */
	| { action: 'look'; search: MessageSearch }
	/** The search ends and the box keeps what it shows. `pass` leaves the key to the box. */
	| { action: 'keep'; pass: boolean }
	/** The search ends and the draft comes back. */
	| { action: 'cancel' }

const KEEPS = new Set(['Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])

/**
 * What one key does while a search runs. `again` says the key is the one that starts the search,
 * which goes on to the next older match.
 */
export function searchKey(search: MessageSearch, press: SearchKeyPress, again: boolean): SearchKey {
	// An input method, and the clipboard's own keys, act on the box: the match is kept and they go on.
	const clipboard =
		!again &&
		(press.ctrlKey || press.metaKey) &&
		!press.altKey &&
		['v', 'x'].includes(press.key.toLowerCase())
	if (press.composing || press.key === 'Dead' || press.key === 'Process' || clipboard)
		return { action: 'keep', pass: true }
	const { query, at } = search
	if (again || press.key === 'ArrowUp')
		return { action: 'look', search: look(search, query, at + 1, 1) }
	if (press.key === 'ArrowDown') return { action: 'look', search: look(search, query, at - 1, -1) }
	if (press.key === 'Escape') return { action: 'cancel' }
	if (press.key === 'Backspace')
		return query === ''
			? { action: 'cancel' }
			: {
					action: 'look',
					search: look(search, query.slice(0, -1), Math.max(at, 0), 1),
				}
	if (KEEPS.has(press.key)) return { action: 'keep', pass: false }
	// A named key, or a chord, types nothing into the search.
	if (press.key.length !== 1 || press.metaKey || (press.ctrlKey && !press.altKey))
		return { action: 'look', search }
	return {
		action: 'look',
		search: look(search, query + press.key, Math.max(at, 0), 1),
	}
}

/** Said to a screen reader beside the search line; the line itself shows only what is searched for. */
export function searchReport(search: MessageSearch): string {
	const found =
		search.at >= 0 && !search.failed ? `, match ${search.at + 1} of ${search.entries.length}` : ''
	return `Search earlier messages: ${search.query}${found}${search.failed ? ', no match' : ''}`
}
