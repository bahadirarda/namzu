import type { HostedSearchSource } from '../types/provider/stream.js'

/** The most sources kept of one hosted search, and the longest of each part of one. */
const MAX_SOURCES = 20
const MAX_URL_CHARS = 2048
const MAX_TITLE_CHARS = 300

/**
 * What a hosted search said it used, as addresses a person may follow: web addresses that carry no
 * sign-in, each once, in the order given. `undefined` when nothing of it can be shown as a link.
 */
export function admitSearchSources(value: unknown): HostedSearchSource[] | undefined {
	if (!Array.isArray(value)) return undefined
	const sources = new Map<string, HostedSearchSource>()
	for (const entry of value) {
		if (sources.size >= MAX_SOURCES) break
		const { url, title } = (entry ?? {}) as { url?: unknown; title?: unknown }
		if (typeof url !== 'string' || url.length > MAX_URL_CHARS || sources.has(url)) continue
		let address: URL
		try {
			address = new URL(url)
		} catch {
			continue
		}
		if (address.protocol !== 'http:' && address.protocol !== 'https:') continue
		if (address.username || address.password) continue
		const named =
			typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS) : ''
		sources.set(url, { url, ...(named ? { title: named } : {}) })
	}
	return sources.size ? [...sources.values()] : undefined
}
