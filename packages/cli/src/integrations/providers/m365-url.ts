/**
 * The address rules for the Microsoft 365 proxy, apart from the rest of its
 * helpers so the settings reader can use them without loading the SDK.
 */

export const M365_NOT_LOOPBACK_MESSAGE =
	'Namzu only talks to a Microsoft 365 proxy on this computer.'

/**
 * The `/v1` base of a proxy address, or null when the address is not on this
 * computer. Only `127.0.0.1`, `::1` and `localhost` over http or https count;
 * credentials, queries and fragments are refused.
 */
export function normalizeProxyUrl(raw: string): string | null {
	const text = raw.trim()
	if (!text || text.length > 2048 || /[\s\p{Cc}\\]/u.test(text)) return null
	const url = URL.parse(text)
	if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null
	if (url.username || url.password || url.search || url.hash) return null
	const host = url.hostname.toLowerCase()
	if (host !== '127.0.0.1' && host !== '[::1]' && host !== 'localhost') return null
	const path = url.pathname.replace(/\/+$/, '')
	const base = path.endsWith('/v1') ? path : `${path}/v1`
	return `${url.origin}${base}`
}
