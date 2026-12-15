/**
 * One reading of the address a person types for a decision server. Every place that takes an
 * address (the config loader, the saved connection, the setup flow, the drivers, the privacy
 * note) goes through here, so they agree on what a bare `127.0.0.1:11434` or a pasted
 * `http://host/v1/` means.
 */

const PATH_SUFFIXES = /\/v1\/(?:chat\/completions|systemone)$/u

/**
 * The base address of a server: `http://host:port[/prefix]` with no trailing slash and none of
 * `/v1`, `/v1/chat/completions` or `/v1/systemone`. A bare `host:port` is read as `http://`.
 * Only `http` and `https` are accepted; `undefined` means the text is not an address.
 */
export function normalizeDecisionAddress(input: string): string | undefined {
	const text = input.trim()
	if (text.length === 0) return undefined
	let url: URL
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `http://${text}`)
	} catch {
		return undefined
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
	if (url.hostname.length === 0) return undefined
	let path = url.pathname.replace(/\/+$/u, '')
	path = path.replace(PATH_SUFFIXES, '').replace(/\/v1$/u, '')
	return `${url.protocol}//${url.host}${path}`
}

/** Whether an address names this computer: a loopback address or `localhost`. */
export function isLocalAddress(input: string): boolean {
	const base = normalizeDecisionAddress(input)
	if (base === undefined) return false
	const host = new URL(base).hostname.replace(/^\[|\]$/gu, '').toLowerCase()
	return (
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host === '::1' ||
		/^127(?:\.\d{1,3}){3}$/u.test(host)
	)
}
