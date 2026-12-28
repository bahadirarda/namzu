/** What can be cleared from the built-in browser. */
export interface BrowserDataKinds {
	/** The pages visited (`browser-history.ts`). */
	history: boolean
	/** Cookies and what sites store: signing in again is needed. */
	siteData: boolean
	/** Cached images and files. */
	cache: boolean
}

export interface BrowserDataSummary {
	/** The sites in the history, and the one visited last; absent where it could not be read. */
	history?: { sites: number; last?: string }
	/** How many sites hold cookies. */
	sites: number
	cacheBytes: number
	/** Namzu is browsing right now, so what it is using is left alone. */
	inUse: boolean
}

export function readBrowserDataKinds(value: unknown): BrowserDataKinds {
	const item = value as Partial<BrowserDataKinds> | null | undefined
	return {
		history: item?.history === true,
		siteData: item?.siteData === true,
		cache: item?.cache === true,
	}
}
