/**
 * What the Browser pane may open, as pure rules with no Electron in them.
 *
 * A web address (http or https) is open to the whole web, as in any browser. A local file is open
 * only when it sits inside the conversation's work folder, so a page the conversation wrote can be
 * shown, and a page cannot be used to read the rest of the disk. Words typed into the address bar
 * are searched for. Everything else is refused.
 */

import { findSecretShape } from '@namzu/sdk'
import { looksLikeSecretToken } from './recording/scrubber.js'

export type AddressResult = { ok: true; url: string } | { ok: false; reason: string }

const DRIVE = /^[A-Za-z]:\//
const REFUSED_FILE = 'Only files inside this conversation’s work folder can be opened here.'
const REFUSED_KIND = 'Type a web address, or a file in the work folder.'

/** A path with forward slashes only, dots resolved, and no trailing slash (a drive root keeps it). */
export function cleanPath(path: string): string {
	const slashes = path.replace(/\\/g, '/')
	const drive = DRIVE.test(slashes) ? slashes.slice(0, 2) : ''
	const rest = drive ? slashes.slice(2) : slashes
	const parts: string[] = []
	for (const part of rest.split('/')) {
		if (part === '' || part === '.') continue
		if (part === '..') parts.pop()
		else parts.push(part)
	}
	return `${drive}/${parts.join('/')}`
}

/** True for an absolute path of either kind: a drive letter, a share, or a leading slash. */
export function isAbsolutePath(path: string): boolean {
	return DRIVE.test(path.replace(/\\/g, '/')) || /^[\\/]/.test(path)
}

/** Whether `target` is `root` or below it. A drive's case is not compared when `caseless` is set. */
export function isInside(root: string, target: string, caseless: boolean): boolean {
	const fold = (value: string) => (caseless ? value.toLowerCase() : value)
	const base = fold(cleanPath(root))
	const path = fold(cleanPath(target))
	if (path === base) return true
	return path.startsWith(base.endsWith('/') ? base : `${base}/`)
}

/** The `file:` address of an absolute local path. */
export function fileUrl(path: string): string {
	const clean = cleanPath(path)
	const drive = DRIVE.test(clean)
	const parts = clean.split('/')
	const head = drive ? [parts[0]] : []
	const tail = (drive ? parts.slice(1) : parts).map(encodeURIComponent)
	return `file://${drive ? '/' : ''}${[...head, ...tail].join('/')}`
}

/** The local path a `file:` address names, with forward slashes; undefined for any other address. */
export function pathOfFileUrl(url: string): string | undefined {
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		return undefined
	}
	if (parsed.protocol !== 'file:') return undefined
	let path: string
	try {
		path = decodeURIComponent(parsed.pathname)
	} catch {
		return undefined
	}
	if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1)
	// A file on a network share keeps its host: \\host\share\file.
	if (parsed.host) path = `//${parsed.host}${path}`
	return path
}

/**
 * The text of an address bar: the whole local path for a file (`C:/Users/me/work/index.html`),
 * the address itself for a web page, and nothing for a blank tab.
 */
export function addressText(url: string): string {
	if (!url || url === 'about:blank') return ''
	return pathOfFileUrl(url) ?? url
}

export interface AddressRules {
	/** The conversation's work folder, or undefined when it has none. */
	workFolder: string | undefined
	/** Windows compares paths without regard to case. */
	caseless: boolean
}

/** Whether a `file:` address may be loaded under these rules. */
export function fileAllowed(url: string, rules: AddressRules): boolean {
	const path = pathOfFileUrl(url)
	return Boolean(path && rules.workFolder && isInside(rules.workFolder, path, rules.caseless))
}

const SEARCH_PAGE = 'https://www.google.com/search'

/** Whether a host name, as `URL` writes it, is this computer. */
export function isThisComputer(hostname: string): boolean {
	const host = hostname
		.toLowerCase()
		.replace(/^\[|\]$/g, '')
		.replace(/\.$/, '')
	if (host === 'localhost' || host.endsWith('.localhost')) return true
	return host === '::1' || host === '0.0.0.0' || /^127(\.\d+){3}$/.test(host)
}

/** Whether a host is this computer or one on the local network, which is reached over http. */
function isLocalHost(hostname: string): boolean {
	if (isThisComputer(hostname)) return true
	const host = hostname
		.toLowerCase()
		.replace(/^\[|\]$/g, '')
		.replace(/\.$/, '')
	// An IPv6 address of the link or of a private range. All four digits of the first group: `URL`
	// drops leading zeros, and `fd::1` is 00fd, which is neither.
	if (host.includes(':')) return /^(fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}):/.test(host)
	if (/^(10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))(\.\d+){2,3}$/.test(host)) return true
	// A name with no dot, or under `.local`, is one only the local network knows.
	return !host.includes('.') || host.endsWith('.local')
}

/**
 * Whether typed text reads as an address rather than words: a dotted name, `localhost`, a
 * bracketed address, a name with a port, or one name closed by a slash.
 */
function readsAsAddress(text: string): boolean {
	return (
		!/\s/.test(text) &&
		/^(?:(?:localhost|[^/\s]+\.[^/\s]+)(?::\d+)?|\[[0-9A-Fa-f:.]+\](?::\d+)?|[^/\s.:]+:\d+|[^/\s.:]+(?=\/$))(?:[/?#].*)?$/i.test(
			text,
		)
	)
}

/** A path on a disk, in any of the ways one is written. */
function looksLikePath(word: string): boolean {
	const bare = word.replace(/^[("'`<[{]+/, '')
	if (/^file:/i.test(bare) || /^[A-Za-z]:[\\/]/.test(bare) || bare.includes('\\')) return true
	if (/^(~|\.{1,2})?\/+[^/\s]/.test(bare)) return true
	// From a folder below: several folders, or a folder and a file name with an ending.
	if (/^https?:\/\//i.test(bare) || !/[A-Za-z]/.test(bare)) return false
	return /^[^/]+(\/[^/]+){2,}\/?$/.test(bare) || /^[^/]+\/[^/]*\.[A-Za-z0-9]{1,8}$/.test(bare)
}

/**
 * Whether typed words may be sent to the search service. Text that looks like a key, a sign-in, a
 * file path or an address with a user name stays on this computer. The match is on shape only.
 */
export function mayBeSearched(text: string): boolean {
	if (findSecretShape(text, { entropy: true })) return false
	if (/\b(password|passwd|pwd|token|secret|api[_-]?key)[=:]\S/i.test(text)) return false
	// One word with an @ inside it reads as a user at a host.
	if (/^[^\s@]+@[^\s@]/.test(text) && !/\s/.test(text)) return false
	return !text.split(/\s+/).some(
		(word) =>
			looksLikeSecretToken(word) ||
			looksLikePath(word) ||
			// name:password@host, or a user at a host name or number.
			/[^\s@/]:[^\s@/]*@/.test(word) ||
			/[^\s@]@(localhost\b|\[|(\d{1,3}\.){3}\d{1,3}\b|([\p{L}\p{N}-]+\.)+\p{L}{2,}|[\p{L}\p{N}-]+:)/iu.test(
				word,
			),
	)
}

/**
 * Reads what a person typed, or a path a turn wrote (`relative` allows a path from the work folder).
 * `search` is for the address bar: words that are not an address are then searched for.
 * Returns the address to load, or the words to tell the person.
 */
export function resolveAddress(
	input: string,
	rules: AddressRules,
	options: { relative?: boolean; search?: boolean } = {},
): AddressResult {
	const text = input.trim()
	if (!text || text.length > 4096) return { ok: false, reason: REFUSED_KIND }
	if (/^file:/i.test(text)) {
		const url = fileUrl(pathOfFileUrl(text) ?? '')
		return pathOfFileUrl(text) && fileAllowed(url, rules)
			? { ok: true, url }
			: { ok: false, reason: REFUSED_FILE }
	}
	const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(text)?.[1]
	const drivePath = DRIVE.test(text.replace(/\\/g, '/'))
	// "localhost:3000" has a colon but no scheme: a port follows it.
	const hostWithPort = /^[^/\s:]+:\d+([/?#]|$)/.test(text)
	// "error: not found" typed into the bar is words, not an address of the kind "error".
	const words = options.search === true && /\s/.test(text) && !/^https?:\/\//i.test(text)
	if (scheme && !drivePath && !hostWithPort && !words) {
		if (!/^https?$/i.test(scheme)) return { ok: false, reason: REFUSED_KIND }
		try {
			const parsed = new URL(text)
			return parsed.hostname ? { ok: true, url: parsed.href } : { ok: false, reason: REFUSED_KIND }
		} catch {
			return { ok: false, reason: REFUSED_KIND }
		}
	}
	const asPath = isAbsolutePath(text)
		? text
		: options.relative && rules.workFolder
			? `${rules.workFolder}/${text}`
			: undefined
	if (asPath !== undefined) {
		const url = fileUrl(asPath)
		return fileAllowed(url, rules) ? { ok: true, url } : { ok: false, reason: REFUSED_FILE }
	}
	// A bare host such as "example.com" or "localhost:3000" is a web address without its scheme.
	if (readsAsAddress(text)) {
		try {
			const secure = new URL(`https://${text}`)
			return {
				ok: true,
				url: isLocalHost(secure.hostname) ? new URL(`http://${text}`).href : secure.href,
			}
		} catch {
			return { ok: false, reason: REFUSED_KIND }
		}
	}
	if (options.search && mayBeSearched(text))
		return { ok: true, url: `${SEARCH_PAGE}?${new URLSearchParams({ q: text })}` }
	return { ok: false, reason: REFUSED_KIND }
}

/** A restart keeps only the address needed to find a page again. */
export function restorableAddress(input: string, rules: AddressRules): string | undefined {
	if (!/^(https?|file):/i.test(input)) return undefined
	const result = resolveAddress(input, rules)
	if (!result.ok) return undefined
	const url = new URL(result.url)
	url.username = ''
	url.password = ''
	// Live navigation accepts arbitrary queries, including sign-in tokens.
	url.search = ''
	url.hash = ''
	return url.href
}

/**
 * The sites an agent's tabs may reach, as the engine compiled them from its own permission rules and
 * passed when the tab was opened. Each entry is a host (`example.com`), a host and everything under it
 * (`*.example.com`), or `*`. `deny` wins over `allow`; an empty or missing `allow` allows every host.
 */
export interface SiteRules {
	allow?: readonly string[]
	deny?: readonly string[]
}

function hostMatches(host: string, pattern: string): boolean {
	const entry = pattern.trim().toLowerCase()
	if (entry === '*') return true
	if (entry.startsWith('*.')) {
		const base = entry.slice(2)
		return host === base || host.endsWith(`.${base}`)
	}
	return host === entry
}

/** Whether a web address is open under the site rules. Files and blank pages are not a site. */
export function siteAllowed(url: string, sites: SiteRules | undefined): boolean {
	if (!sites) return true
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		return false
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
	const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
	if (sites.deny?.some((pattern) => hostMatches(host, pattern))) return false
	if (!sites.allow || sites.allow.length === 0) return true
	return sites.allow.some((pattern) => hostMatches(host, pattern))
}

/** The names a query gives to what signs a person in; such a query is not written down. */
const SIGNS_IN = /token|secret|pass|pwd|key|sig|auth|code|session|sid|ticket|nonce|state|jwt|cred/i

/** The words of a path after which a random run is a way in: a reset, an invitation, a sign-in. */
const WAY_IN_PATH = new Set(
	'activate activation auth confirm confirmation invitation invite login magic magiclink otp password passwd recover recovery reset secret session signin sign token unsubscribe verification verify'.split(
		' ',
	),
)

/**
 * Whether a path leads to a way in: a word such as `reset-password` or `magic` with one random run
 * somewhere after it. A random run alone is kept, since a commit or a shared document is named by
 * one, and so is a title of several words.
 */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function pathSignsIn(pathname: string): boolean {
	let named = false
	for (const segment of pathname.split('/')) {
		const words = segment.toLowerCase().split(/[-_.]/)
		const random =
			UUID.test(segment) ||
			(looksLikeSecretToken(segment) && words.filter((word) => /^[a-z]+$/.test(word)).length < 3)
		if (named && random) return true
		if (words.some((word) => WAY_IN_PATH.has(word))) named = true
	}
	return false
}

/**
 * An address as the browsing history keeps it: a web page without user name, password or fragment,
 * and with its query only when nothing in it looks like a way in. Undefined when it is not kept.
 */
export function historyAddress(input: string): string | undefined {
	let url: URL
	try {
		url = new URL(input)
	} catch {
		return undefined
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
	url.username = ''
	url.password = ''
	url.hash = ''
	const unsafe = [...url.searchParams].some(
		([name, value]) => SIGNS_IN.test(name) || looksLikeSecretToken(value),
	)
	if (unsafe || findSecretShape(url.search)) url.search = ''
	// A known key or token written into the path itself, or a link that signs somebody in.
	if (findSecretShape(url.pathname) || pathSignsIn(url.pathname)) return undefined
	return url.href
}
