/** What can be cleared from the built-in browser. It keeps no history of pages visited. */
export interface BrowserDataKinds {
	/** Cookies and what sites store: signing in again is needed. */
	siteData: boolean
	/** Cached images and files. */
	cache: boolean
}

export interface BrowserDataSummary {
	/** How many sites hold cookies. */
	sites: number
	cacheBytes: number
	/** Namzu is browsing right now, so what it is using is left alone. */
	inUse: boolean
}

export function readBrowserDataKinds(value: unknown): BrowserDataKinds {
	const item = value as Partial<BrowserDataKinds> | null | undefined
	return { siteData: item?.siteData === true, cache: item?.cache === true }
}
