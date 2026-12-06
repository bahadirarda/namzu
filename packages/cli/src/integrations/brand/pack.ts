import { randomBytes } from 'node:crypto'
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
	BRAND_DIR,
	BRAND_LOCAL_FILE,
	BRAND_PACK_DIR,
	BRAND_VOUCHER,
	type BrandManifest,
	BrandPackError,
	type PackFiles,
	type ResolvedBrand,
	brandPolicyDir,
	brandTrustedKeys,
	loadBrandImages,
	resolveBrand,
	toResolvedBrand,
	verifyBrandFiles,
} from '@namzu/sdk/brand'
import { ExtensionError } from '../extensions/errors.js'
import { openPackage } from '../extensions/package.js'
import { removeTree } from '../extensions/store.js'

/**
 * Brand packs in the extension store. A pack is added from a signed `.nzx` like any extension, but it is
 * data only: it is verified, unpacked to `<home>/brand/pack/` and read from there on every start, by this
 * engine and by the Desktop app. Nothing of it runs, so there is nothing to enable and no notice to read.
 */

/** True when a package's manifest says `kind: "brand"`; it is read without trusting it. */
export function isBrandPackage(files: PackFiles): boolean {
	const bytes = files.get('namzu-extension.json')?.bytes
	if (!bytes || bytes.length > 64 * 1024) return false
	try {
		return (JSON.parse(bytes.toString('utf8')) as { kind?: unknown }).kind === 'brand'
	} catch {
		return false
	}
}

export interface BrandInstall {
	readonly manifest: BrandManifest
	readonly brand: ResolvedBrand
	readonly dev: boolean
	readonly keyId: string
	readonly replaced: string | undefined
}

const asExtensionError = (e: unknown): never => {
	if (e instanceof BrandPackError) throw new ExtensionError(e.code, 'brand', e.message)
	throw e
}

/** Verify a package and make the pack the active brand. Nothing is written for a pack that fails a step. */
export function addBrandPackage(
	home: string,
	source: Buffer,
	options: { env?: NodeJS.ProcessEnv; machine?: boolean; policyDir?: string } = {},
): BrandInstall {
	const files = openPackage(source)
	try {
		const verified = verifyBrandFiles(files, brandTrustedKeys(options.env ?? process.env))
		const images = loadBrandImages(verified.manifest, files)
		const brand = toResolvedBrand(verified.manifest, images, {
			trust: 'signed',
			verifiedBy: BRAND_VOUCHER,
			source: options.machine ? 'policy' : 'pack',
		})
		const base = options.machine
			? (options.policyDir ?? brandPolicyDir(options.env ?? process.env))
			: join(home, BRAND_DIR)
		const replaced = readPackId(base)
		mkdirSync(base, { recursive: true, mode: 0o755 })
		const stage = join(base, `.stage-${randomBytes(6).toString('hex')}`)
		for (const [name, f] of files) {
			const full = join(stage, ...name.split('/'))
			mkdirSync(dirname(full), { recursive: true })
			writeFileSync(full, f.bytes, { mode: 0o644 })
		}
		const live = join(base, BRAND_PACK_DIR)
		const old = join(base, `.old-${randomBytes(6).toString('hex')}`)
		if (existsSync(live)) renameSync(live, old)
		try {
			renameSync(stage, live)
		} catch (e) {
			if (existsSync(old)) renameSync(old, live)
			removeTree(stage)
			throw e
		}
		if (existsSync(old)) removeTree(old)
		// A plain local file is the lesser claim: the pack replaces it rather than sitting under it.
		const local = join(base, BRAND_LOCAL_FILE)
		if (existsSync(local) && !options.machine) unlinkSync(local)
		return {
			manifest: verified.manifest,
			brand,
			dev: verified.dev,
			keyId: verified.keyId,
			replaced,
		}
	} catch (e) {
		return asExtensionError(e)
	}
}

function readPackId(base: string): string | undefined {
	try {
		const m = JSON.parse(
			readFileSync(join(base, BRAND_PACK_DIR, 'namzu-extension.json'), 'utf8'),
		) as {
			id?: unknown
		}
		return typeof m.id === 'string' ? m.id : undefined
	} catch {
		return undefined
	}
}

/** The id of the pack installed for this person, when there is one (read without verifying). */
export const installedBrandId = (home: string): string | undefined =>
	readPackId(join(home, BRAND_DIR))

/** Remove the person's brand (the pack and any local file). The product is Namzu again at the next start. */
export function removeBrand(
	home: string,
	options: { machine?: boolean; env?: NodeJS.ProcessEnv; policyDir?: string } = {},
): boolean {
	const base = options.machine
		? (options.policyDir ?? brandPolicyDir(options.env ?? process.env))
		: join(home, BRAND_DIR)
	let removed = false
	const pack = join(base, BRAND_PACK_DIR)
	if (existsSync(pack)) {
		removeTree(pack)
		removed = true
	}
	const local = join(base, BRAND_LOCAL_FILE)
	if (existsSync(local)) {
		try {
			chmodSync(local, 0o600)
		} catch {
			// not ours to change; the removal below says so
		}
		unlinkSync(local)
		removed = true
	}
	return removed
}

export { resolveBrand }
