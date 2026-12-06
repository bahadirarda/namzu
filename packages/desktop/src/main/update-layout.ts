import { createHash } from 'node:crypto'
import { win32 } from 'node:path'

/**
 * The versioned install layout (docs/cli/desktop-launcher.md): `Namzu.exe` is a small launcher, each
 * version lives in `app-<version>\`, and `current.json` says which one runs. The Rust crates
 * (`namzu-launcher-core`, `namzu-updater-core`) own the rules; this file reads the same facts and is
 * held to the same conformance vectors (`conformance/namzu-updater/`).
 */
export type LayoutState = 'ok' | 'trial' | 'failed'

export interface FailedVersion {
	version: string
	reason: string
	at: number
}

export interface CurrentFile {
	current: string
	previous?: string
	state: LayoutState
	trialSince?: number
	failed: FailedVersion[]
	failures: number
	paused?: string
	launcherVersion?: string
	/** The trial's app ended normally before it was marked good: not a failed start. */
	quitClean?: boolean
}

export const launcherName = 'Namzu.exe'
export const appExeName = 'Namzu-app.exe'
export const currentFileName = 'current.json'
export const appFolderPrefix = 'app-'
export const readyFileName = '.ready'

/** A version that cannot name a folder outside the install folder (the same rule as the Rust side). */
export function validVersion(version: unknown): version is string {
	return (
		typeof version === 'string' &&
		version !== '' &&
		!version.includes('..') &&
		/^[A-Za-z0-9.+_-]+$/.test(version)
	)
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** `current.json` as the launcher reads it; `undefined` for anything it would refuse. */
export function parseCurrentFile(text: string): CurrentFile | undefined {
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		return undefined
	}
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	if (!validVersion(raw.current)) return undefined
	if (raw.state !== 'ok' && raw.state !== 'trial' && raw.state !== 'failed') return undefined
	const optionalVersion = (field: string): string | undefined | null => {
		const found = raw[field]
		if (found === undefined) return undefined
		return validVersion(found) ? found : null
	}
	const previous = optionalVersion('previous')
	const paused = optionalVersion('paused')
	if (previous === null || paused === null) return undefined
	if (previous === raw.current) return undefined
	const failed: FailedVersion[] = []
	if (raw.failed !== undefined) {
		if (!Array.isArray(raw.failed)) return undefined
		for (const entry of raw.failed) {
			if (typeof entry !== 'object' || entry === null) return undefined
			const item = entry as Record<string, unknown>
			if (!validVersion(item.version) || typeof item.reason !== 'string') return undefined
			if (item.at !== undefined && !isCount(item.at)) return undefined
			failed.push({ version: item.version, reason: item.reason, at: item.at ?? 0 })
		}
	}
	for (const field of ['trialSince', 'failures'])
		if (raw[field] !== undefined && !isCount(raw[field])) return undefined
	return {
		current: raw.current,
		...(previous === undefined ? {} : { previous }),
		state: raw.state,
		...(raw.trialSince === undefined ? {} : { trialSince: raw.trialSince as number }),
		failed,
		failures: (raw.failures as number | undefined) ?? 0,
		...(paused === undefined ? {} : { paused }),
		...(typeof raw.launcherVersion === 'string' ? { launcherVersion: raw.launcherVersion } : {}),
		...(raw.quitClean === true ? { quitClean: true } : {}),
	}
}

export interface Layout {
	/** The install folder: where `Namzu.exe` (the launcher) and `current.json` are. */
	root: string
	/** The version of the folder this process runs from. */
	version: string
}

export interface DetectDeps {
	exists?: (path: string) => boolean
}

/**
 * Whether `execPath` is the program of an `app-<version>` folder of a versioned install. A
 * development run, the old flat layout and a copy somewhere else all answer no.
 */
export function detectLayout(
	execPath: string,
	platform: string,
	deps: DetectDeps & { exists: (path: string) => boolean },
): Layout | undefined {
	if (platform !== 'win32') return undefined
	if (win32.basename(execPath).toLowerCase() !== appExeName.toLowerCase()) return undefined
	const appDir = win32.dirname(execPath)
	const folder = win32.basename(appDir)
	if (!folder.toLowerCase().startsWith(appFolderPrefix)) return undefined
	const version = folder.slice(appFolderPrefix.length)
	if (!validVersion(version)) return undefined
	const root = win32.dirname(appDir)
	if (!deps.exists(win32.join(root, currentFileName))) return undefined
	if (!deps.exists(win32.join(root, launcherName))) return undefined
	return { root, version }
}

export const launcherPath = (root: string): string => win32.join(root, launcherName)
export const currentFilePath = (root: string): string => win32.join(root, currentFileName)
export const appDirOf = (root: string, version: string): string =>
	win32.join(root, `${appFolderPrefix}${version}`)
export const readyPathOf = (root: string, version: string): string =>
	win32.join(appDirOf(root, version), readyFileName)
export const stagingDirOf = (root: string): string => win32.join(root, 'staging')

/**
 * The digest the feed names for a package: SHA-256 over the lines `path NUL size NUL sha256 LF`,
 * sorted by path (bytewise). Same as `manifest.rs` and `scripts/pack-layout.mjs`.
 */
export function manifestDigest(files: { path: string; size: number; sha256: string }[]): string {
	const hash = createHash('sha256')
	const sorted = [...files].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
	for (const file of sorted)
		hash.update(Buffer.concat([Buffer.from(`${file.path}\0${file.size}\0${file.sha256}\n`)]))
	return hash.digest('hex')
}

/** Compares plain `x.y.z` versions; undefined when either is not one. */
export function compareVersionParts(a: string, b: string): number | undefined {
	const parse = (v: string): number[] | undefined => {
		const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(v.trim())
		return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined
	}
	const left = parse(a)
	const right = parse(b)
	if (!left || !right) return undefined
	for (let i = 0; i < 3; i++) {
		const d = (left[i] ?? 0) - (right[i] ?? 0)
		if (d !== 0) return d
	}
	return 0
}
