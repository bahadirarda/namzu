import type { Session } from 'electron'
import type { BrowserDataKinds, BrowserDataSummary } from '../shared/browser-data.js'
import type { BrowsingHistory } from './browser-history.js'

/** The kinds of storage that hold what a site keeps about a person, apart from its cached files. */
const SITE_STORAGE = [
	'cookies',
	'filesystem',
	'indexdb',
	'localstorage',
	'serviceworkers',
	'cachestorage',
] as const

/** The sessions that can be cleared now, and whether some are held because Namzu is using them. */
export interface BrowserDataSessions {
	free: readonly Session[]
	held: number
}

export async function browserDataSummary(
	{ free, held }: BrowserDataSessions,
	visited: Pick<BrowsingHistory, 'sites'>,
): Promise<BrowserDataSummary> {
	const history = visited.sites()
	const sites = new Set<string>()
	let cacheBytes = 0
	for (const session of free) {
		for (const cookie of await session.cookies.get({}))
			if (cookie.domain) sites.add(cookie.domain.replace(/^\./, ''))
		cacheBytes += await session.getCacheSize()
	}
	return { ...(history ? { history } : {}), sites: sites.size, cacheBytes, inUse: held > 0 }
}

export async function clearBrowserData(
	{ free }: BrowserDataSessions,
	kinds: BrowserDataKinds,
	/** Asked again at each one: the dialog promised that what is in use stays. */
	stillFree: (session: Session) => boolean,
	visited: Pick<BrowsingHistory, 'clear'>,
): Promise<void> {
	// It is one file for every browser here. One that cannot be written is said, not passed over.
	if (kinds.history) visited.clear()
	for (const session of free) {
		const steps = [
			...(kinds.siteData
				? [
						() => session.clearStorageData({ storages: [...SITE_STORAGE] }),
						// A sign-in the page asked for with the system's own box.
						() => session.clearAuthCache(),
					]
				: []),
			...(kinds.cache ? [() => session.clearCache()] : []),
		]
		// Looked at before each step: browsing can begin while the one before it runs.
		for (const step of steps) if (stillFree(session)) await step()
	}
}
