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
	return parseAddress(input).base
}

/** Why an address is refused, in plain words, or `undefined` when it is fine. */
export function decisionAddressProblem(input: string): string | undefined {
	return parseAddress(input).problem
}

const BAD = 'The decision server address is not an http or https address'

function parseAddress(input: string): { base?: string; problem?: string } {
	const text = input.trim()
	if (text.length === 0) return { problem: BAD }
	let url: URL
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `http://${text}`)
	} catch {
		return { problem: BAD }
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return { problem: BAD }
	if (url.hostname.length === 0) return { problem: BAD }
	if (url.username !== '' || url.password !== '') {
		return {
			problem:
				'The decision server address must not carry a user name or password; use the key setting',
		}
	}
	if (url.search !== '' || text.includes('?')) {
		return { problem: 'The decision server address must not carry a query string' }
	}
	let path = url.pathname.replace(/\/+$/u, '')
	path = path.replace(PATH_SUFFIXES, '').replace(/\/v1$/u, '')
	return { base: `${url.protocol}//${url.host}${path}` }
}

/** Whether an address names this computer: `localhost`, 127.0.0.0/8 or `::1`. */
export function isLocalAddress(input: string): boolean {
	const base = normalizeDecisionAddress(input)
	if (base === undefined) return false
	const host = new URL(base).hostname.replace(/^\[|\]$/gu, '').toLowerCase()
	return host === 'localhost' || host === '::1' || isLoopbackV4(host)
}

function isLoopbackV4(host: string): boolean {
	const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host)
	return m?.slice(1).every((part) => Number(part) <= 255) === true
}
