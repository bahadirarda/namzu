/**
 * The pages a person visited in the built-in browser: what the address bar suggests from and the
 * history list shows. It is kept on this computer and is never given to the model.
 */

/** A page the address bar offers for what is typed. */
export interface BrowserSuggestion {
	url: string
	title: string
	/** The address as the bar shows it, without its scheme. */
	address: string
}

/** One line of the history list: a page on one day, at the last time it was opened that day. */
export interface BrowserVisit {
	id: string
	url: string
	title: string
	/** The site, for the line under the title. */
	host: string
	at: number
}

export type BrowserHistoryRequest =
	| { kind: 'suggest'; query: string }
	| { kind: 'list'; query: string; offset: number }
	| { kind: 'remove'; ids: string[] }
	/** Every visit of one address: a suggestion that was removed does not come back. */
	| { kind: 'forget'; url: string }

export interface BrowserHistoryAnswer {
	suggestions?: BrowserSuggestion[]
	visits?: BrowserVisit[]
	/** How many lines match, of which `visits` is one page. */
	total?: number
}

/** How many lines of the history list are sent at a time. */
export const HISTORY_PAGE = 100
/** How many lines are kept, and so how many can be removed at once. */
export const MAX_HISTORY_ROWS = 5000

/** An address without the beginnings nobody types: its scheme and `www.`. */
export function bareAddress(url: string): string {
	return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '')
}

/** The address as it is shown: without those, and without a lone slash at its end. */
export function shownAddress(url: string): string {
	const bare = bareAddress(url)
	return bare.indexOf('/') === bare.length - 1 ? bare.slice(0, -1) : bare
}

export function readBrowserHistoryRequest(value: unknown): BrowserHistoryRequest {
	const invalid = () => new Error('Invalid browsing history request.')
	if (!value || typeof value !== 'object') throw invalid()
	const request = value as Record<string, unknown>
	const text = (input: unknown, max: number) => {
		if (typeof input !== 'string' || input.length > max) throw invalid()
		return input
	}
	switch (request.kind) {
		case 'suggest':
			return { kind: 'suggest', query: text(request.query, 2048) }
		case 'list': {
			const { offset } = request
			if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) throw invalid()
			return { kind: 'list', query: text(request.query, 500), offset }
		}
		case 'remove': {
			const { ids } = request
			if (!Array.isArray(ids) || ids.length > MAX_HISTORY_ROWS) throw invalid()
			return { kind: 'remove', ids: ids.map((id) => text(id, 100)) }
		}
		case 'forget':
			return { kind: 'forget', url: text(request.url, 4096) }
		default:
			throw invalid()
	}
}
