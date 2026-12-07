/**
 * The feed of the versioned layout: `latest.json` on the rolling `desktop-latest` release, next to
 * the app archive it names. `latest.yml` and the installer stay on the release for installs that
 * still update the old way; this file is what the layout's own updater reads.
 */
export interface LatestFeed {
	version: string
	/** The archive of the whole `app-<version>` tree, a file of the same release. */
	archive: { name: string; size: number; sha512: string }
	/** SHA-256 over the package's `manifest.json` lines (see `manifestDigest`). */
	manifestDigest: string
}

const nameOk = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/
const versionOk = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/

/** The feed's text as a feed, or `undefined` for anything that is not one. */
export function parseLatestJson(text: string): LatestFeed | undefined {
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		return undefined
	}
	if (typeof value !== 'object' || value === null) return undefined
	const raw = value as Record<string, unknown>
	if (raw.schema !== 1) return undefined
	if (typeof raw.version !== 'string' || !versionOk.test(raw.version)) return undefined
	const archive = raw.archive
	if (typeof archive !== 'object' || archive === null) return undefined
	const file = archive as Record<string, unknown>
	if (typeof file.name !== 'string' || !nameOk.test(file.name) || file.name.includes('..'))
		return undefined
	if (typeof file.size !== 'number' || !Number.isSafeInteger(file.size) || file.size <= 0)
		return undefined
	if (typeof file.sha512 !== 'string' || !/^[0-9a-f]{128}$/.test(file.sha512)) return undefined
	if (typeof raw.manifestDigest !== 'string' || !/^[0-9a-f]{64}$/.test(raw.manifestDigest))
		return undefined
	return {
		version: raw.version,
		archive: { name: file.name, size: file.size, sha512: file.sha512 },
		manifestDigest: raw.manifestDigest,
	}
}

/**
 * The feed a versioned install falls back to when its `app-update.yml` names none (Desktop 0.8.51 to
 * 0.8.54 shipped that file with only a cache folder name). It is the `publish.url` of
 * electron-builder.yml, which stays the single source: update-feed.test.ts fails when the two differ.
 */
export const BUILT_IN_FEED_BASE =
	'https://github.com/bahadirarda/namzu/releases/download/desktop-latest/'

/** The folder URL the build's `app-update.yml` names (`url: https://.../desktop-latest/`). */
export function feedBaseFromAppUpdate(yml: string | undefined): string | undefined {
	const match = yml ? /^url:\s*(\S+)\s*$/m.exec(yml) : null
	if (!match?.[1]) return undefined
	return normalizeBase(match[1])
}

/** A folder URL ending in `/`; only http(s). */
export function normalizeBase(url: string): string | undefined {
	try {
		const parsed = new URL(url)
		if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined
		const text = parsed.href
		return text.endsWith('/') ? text : `${text.replace(/[^/]*$/, '')}`
	} catch {
		return undefined
	}
}

export const latestJsonName = 'latest.json'
export const latestJsonUrl = (base: string): string => new URL(latestJsonName, base).href
export const archiveUrl = (base: string, name: string): string => new URL(name, base).href
