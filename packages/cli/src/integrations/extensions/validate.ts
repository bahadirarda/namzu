import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
	BrandPackError,
	loadBrandImages,
	parseBrandManifest,
	verifyBrandFiles,
} from '@namzu/sdk/brand'
import { isBrandPackage } from '../brand/pack.js'
import { ExtensionError } from './errors.js'
import type { TrustedKey } from './keys.js'
import { PLATFORMS, parseManifest } from './manifest.js'
import { type PackageFile, openPackage } from './package.js'
import type { Localized, ManifestIssue } from './types.js'
import { checkHashes, checkPackageFiles, verifyPackage } from './verify.js'

/** `namzu extension validate`: the developer's check. Runs nothing from the target and installs nothing. */
export interface ValidationReport {
	readonly kind: 'folder' | 'package'
	readonly ok: boolean
	readonly issues: ManifestIssue[]
	/** What was and was not proven about the signature. */
	readonly signature: string
	readonly id?: string
	readonly version?: string
	/** What is not wrong enough to refuse but should be fixed, such as a package file name off the convention. */
	readonly warnings?: string[]
}

/**
 * The convention for a package file: `<id>-<version>-<platform>.nzx`. A brand pack runs nothing, so it is
 * `<id>-<version>.nzx`, and a build may tag it with one platform name the package format knows.
 * Returns a sentence when it is not followed.
 */
export function packageNameWarning(
	fileName: string,
	id: string,
	version: string,
	platforms: readonly string[],
	brand = false,
): string | undefined {
	const base = fileName.split(/[\\/]/).pop() ?? fileName
	if (brand) {
		if (
			base === `${id}-${version}.nzx` ||
			PLATFORMS.some((p) => base === `${id}-${version}-${p}.nzx`)
		)
			return undefined
		return `the package file is named ${base}; name it <id>-<version>.nzx, for example ${id}-${version}.nzx, so a person can tell which brand pack and version it is`
	}
	if (platforms.some((p) => base === `${id}-${version}-${p}.nzx`)) return undefined
	const example = `${id}-${version}-${platforms[0] ?? 'win32-x64'}.nzx`
	return `the package file is named ${base}; name it <id>-<version>-<platform>.nzx, for example ${example}, so a person can tell which extension, version and platform it is`
}

/**
 * The display name never repeats Namzu: the extension runs in Namzu, so the person already knows where
 * it is. A sentence for each language whose name starts with "Namzu", or none.
 */
export function displayNameWarnings(name: Localized): string[] {
	return Object.entries(name)
		.filter(([, v]) => /^\s*namzu\b/i.test(v))
		.map(
			([tag, v]) =>
				`the ${tag} name "${v}" starts with Namzu; leave it out ("${v.replace(/^\s*namzu\s+/i, '')}"), since the extension already runs in Namzu`,
		)
}

const fromError = (e: unknown): ManifestIssue => {
	if (e instanceof ExtensionError) return { rule: e.check, path: '', message: e.message }
	return { rule: 'V', path: '', message: (e as Error).message }
}

export function validateFolder(dir: string): ValidationReport {
	const file = join(dir, 'namzu-extension.json')
	if (!existsSync(file))
		return {
			kind: 'folder',
			ok: false,
			issues: [{ rule: 'V', path: '', message: 'there is no namzu-extension.json in this folder' }],
			signature: 'not checked (a folder is not signed)',
		}
	const manifestBytes = readFileSync(file)
	if (isBrandPackage(new Map([['namzu-extension.json', { bytes: manifestBytes }]])))
		return validateBrandFolder(dir, manifestBytes)
	const parsed = parseManifest(manifestBytes)
	if (!parsed.ok)
		return {
			kind: 'folder',
			ok: false,
			issues: parsed.issues,
			signature: 'not checked (a folder is not signed)',
		}
	const files = new Map<string, PackageFile>()
	const walk = (d: string, prefix: string) => {
		for (const e of readdirSync(d, { withFileTypes: true })) {
			const abs = join(d, e.name)
			const rel = prefix ? `${prefix}/${e.name}` : e.name
			if (e.isSymbolicLink()) continue
			if (e.isDirectory()) walk(abs, rel)
			else
				files.set(rel, { bytes: readFileSync(abs), executable: (statSync(abs).mode & 0o111) !== 0 })
		}
	}
	walk(dir, '')
	const issues: ManifestIssue[] = []
	try {
		checkPackageFiles(parsed.manifest, files)
	} catch (e) {
		issues.push(fromError(e))
	}
	const warnings = displayNameWarnings(parsed.manifest.name)
	return {
		kind: 'folder',
		ok: issues.length === 0,
		issues,
		signature: 'not checked (a folder is not signed)',
		id: parsed.manifest.id,
		version: parsed.manifest.version,
		...(warnings.length ? { warnings } : {}),
	}
}

export function validatePackage(
	bytes: Buffer,
	trusted: readonly TrustedKey[],
	fileName?: string,
): ValidationReport {
	const r = validatePackageBytes(bytes, trusted)
	if (fileName === undefined || !r.id || !r.version) return r
	let platforms: readonly string[] = []
	let nameWarnings: string[] = []
	let brand = false
	try {
		const files = openPackage(bytes)
		brand = isBrandPackage(files)
		const m = brand ? undefined : files.get('namzu-extension.json')?.bytes
		const parsed = m ? parseManifest(m) : undefined
		if (parsed?.ok) {
			platforms = parsed.manifest.platforms
			nameWarnings = displayNameWarnings(parsed.manifest.name)
		}
	} catch {
		// a package that cannot be opened has already been refused above
	}
	const w = packageNameWarning(fileName, r.id, r.version, platforms, brand)
	const all = [...(w ? [w] : []), ...nameWarnings]
	return all.length ? { ...r, warnings: all } : r
}

/** A brand pack folder: the manifest's rules, then that each image it names exists and is safe. */
function validateBrandFolder(dir: string, manifestBytes: Buffer): ValidationReport {
	const signature = 'not checked (a folder is not signed)'
	const parsed = parseBrandManifest(manifestBytes, { unsigned: true })
	if (!parsed.ok)
		return {
			kind: 'folder',
			ok: false,
			issues: parsed.issues.map((i) => ({ rule: 'KB', path: i.path, message: i.message })),
			signature,
		}
	const files = new Map<string, PackageFile>()
	for (const key of ['wordmark', 'logo'] as const) {
		const rel = parsed.manifest.brand[key]
		const abs = rel ? join(dir, ...rel.split('/')) : undefined
		if (rel && abs && existsSync(abs) && statSync(abs).isFile())
			files.set(rel, { bytes: readFileSync(abs), executable: false })
	}
	const issues: ManifestIssue[] = []
	try {
		for (const key of ['wordmark', 'logo'] as const) {
			const rel = parsed.manifest.brand[key]
			if (rel && !files.has(rel))
				throw new BrandPackError(
					'bad-package',
					`${rel} is named in the manifest but not in the folder.`,
				)
		}
		loadBrandImages(parsed.manifest, files)
	} catch (e) {
		issues.push({ rule: 'KB', path: '', message: (e as Error).message })
	}
	return {
		kind: 'folder',
		ok: issues.length === 0,
		issues,
		signature,
		...(parsed.manifest.id ? { id: parsed.manifest.id } : {}),
		...(parsed.manifest.version ? { version: parsed.manifest.version } : {}),
	}
}

function validateBrandPackage(
	files: Map<string, PackageFile>,
	trusted: readonly TrustedKey[],
): ValidationReport {
	try {
		const v = verifyBrandFiles(files, trusted)
		loadBrandImages(v.manifest, files)
		return {
			kind: 'package',
			ok: true,
			issues: [],
			signature: v.dev ? 'verified with a DEV key' : 'verified',
			...(v.manifest.id ? { id: v.manifest.id } : {}),
			...(v.manifest.version ? { version: v.manifest.version } : {}),
		}
	} catch (e) {
		return {
			kind: 'package',
			ok: false,
			issues: [{ rule: 'KB', path: '', message: (e as Error).message }],
			signature: 'failed',
		}
	}
}

function validatePackageBytes(bytes: Buffer, trusted: readonly TrustedKey[]): ValidationReport {
	let files: Map<string, PackageFile>
	try {
		files = openPackage(bytes)
	} catch (e) {
		return { kind: 'package', ok: false, issues: [fromError(e)], signature: 'not checked' }
	}
	if (isBrandPackage(files)) return validateBrandPackage(files, trusted)
	try {
		const v = verifyPackage(files, trusted)
		return {
			kind: 'package',
			ok: true,
			issues: [],
			signature: v.dev ? 'verified with a DEV key' : 'verified',
			id: v.manifest.id,
			version: v.manifest.version,
		}
	} catch (e) {
		// Without a trusted key the signature cannot be proven, but the rest still can be checked.
		if (e instanceof ExtensionError && e.code === 'untrusted-publisher') {
			const manifestBytes = files.get('namzu-extension.json')?.bytes
			const list = files.get('files.sha256.json')?.bytes
			const parsed = manifestBytes ? parseManifest(manifestBytes) : undefined
			if (!parsed || !list)
				return { kind: 'package', ok: false, issues: [fromError(e)], signature: 'not verified' }
			if (!parsed.ok)
				return {
					kind: 'package',
					ok: false,
					issues: parsed.issues,
					signature: `not verified: ${e.message}`,
				}
			const issues: ManifestIssue[] = []
			try {
				checkHashes(files, list)
				checkPackageFiles(parsed.manifest, files)
			} catch (err) {
				issues.push(fromError(err))
			}
			return {
				kind: 'package',
				ok: issues.length === 0,
				issues,
				signature: `NOT verified: ${e.message}`,
				id: parsed.manifest.id,
				version: parsed.manifest.version,
			}
		}
		return { kind: 'package', ok: false, issues: [fromError(e)], signature: 'failed' }
	}
}
