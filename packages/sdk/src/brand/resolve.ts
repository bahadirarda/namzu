import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parseBrandManifest } from './manifest.js'
import type { BrandSource, ResolvedBrand } from './text.js'
import {
	BRAND_VOUCHER,
	type BrandKey,
	BrandPackError,
	type PackFiles,
	brandTrustedKeys,
	loadBrandImages,
	toResolvedBrand,
	verifyBrandFiles,
} from './verify.js'

/**
 * Where a brand lives and which one wins. The folder `<home>/brand/` holds an unpacked, verified pack
 * (`pack/`) or an unsigned local `brand.json`; a machine-wide folder an administrator controls is read
 * first. An app update never touches either, so a brand outlives every update and reinstall.
 */

export const BRAND_DIR = 'brand'
export const BRAND_PACK_DIR = 'pack'
export const BRAND_LOCAL_FILE = 'brand.json'
const MAX_FILES = 64
const MAX_TOTAL_BYTES = 1024 * 1024

/** The machine-wide folder, when there is one: `NAMZU_BRAND_POLICY_DIR`, else the system's own place. */
export function brandPolicyDir(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
): string {
	if (env.NAMZU_BRAND_POLICY_DIR) return env.NAMZU_BRAND_POLICY_DIR
	if (platform === 'win32') return join(env.ProgramData ?? 'C:\\ProgramData', 'Namzu', BRAND_DIR)
	if (platform === 'darwin') return '/Library/Application Support/Namzu/brand'
	return '/etc/namzu/brand'
}

/** Every file under a folder, as the in-memory pack the verifier reads. Symlinks and oversize trees are refused. */
export function readPackFolder(dir: string): PackFiles {
	const out = new Map<string, { bytes: Buffer }>()
	let total = 0
	const walk = (d: string): void => {
		for (const entry of readdirSync(d, { withFileTypes: true })) {
			const full = join(d, entry.name)
			if (entry.isSymbolicLink())
				throw new BrandPackError('bad-package', `${entry.name} is a link; a pack holds plain files`)
			if (entry.isDirectory()) walk(full)
			else if (entry.isFile()) {
				const bytes = readFileSync(full)
				total += bytes.length
				if (out.size >= MAX_FILES || total > MAX_TOTAL_BYTES)
					throw new BrandPackError(
						'bad-package',
						'The pack folder is larger than a brand pack may be.',
					)
				out.set(relative(dir, full).split(sep).join('/'), { bytes })
			}
		}
	}
	walk(dir)
	return out
}

export interface BrandResolution {
	readonly brand: ResolvedBrand | null
	/** Why a brand that was found is not used (shown in About and the CLI, never fatal). */
	readonly problems: readonly string[]
}

export interface ResolveBrandOptions {
	readonly home: string
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	/** Override the machine-wide folder (tests). */
	readonly policyDir?: string
	readonly keys?: readonly BrandKey[]
}

function fromFolder(
	base: string,
	source: BrandSource,
	keys: readonly BrandKey[],
): ResolvedBrand | null {
	const packDir = join(base, BRAND_PACK_DIR)
	if (existsSync(packDir) && lstatSync(packDir).isDirectory()) {
		const verified = verifyBrandFiles(readPackFolder(packDir), keys)
		return toResolvedBrand(verified.manifest, loadBrandImages(verified.manifest, verified.files), {
			trust: 'signed',
			verifiedBy: BRAND_VOUCHER,
			source,
		})
	}
	const local = join(base, BRAND_LOCAL_FILE)
	if (existsSync(local)) {
		const parsed = parseBrandManifest(readFileSync(local), { unsigned: true })
		if (!parsed.ok) {
			const first = parsed.issues[0]
			throw new BrandPackError(
				'manifest-invalid',
				`${BRAND_LOCAL_FILE} is refused (${first?.path || 'manifest'}): ${first?.message}`,
			)
		}
		// Its images sit beside it, read plainly: an unsigned file is labelled as such, whatever it names.
		const files = new Map<string, { bytes: Buffer }>()
		for (const key of ['wordmark', 'logo'] as const) {
			const p = parsed.manifest.brand[key]
			if (p === undefined) continue
			const file = join(base, ...p.split('/'))
			if (!existsSync(file) || !lstatSync(file).isFile())
				throw new BrandPackError(
					'bad-package',
					`${p} is named in ${BRAND_LOCAL_FILE} but is not there.`,
				)
			files.set(p, { bytes: readFileSync(file) })
		}
		return toResolvedBrand(parsed.manifest, loadBrandImages(parsed.manifest, files), {
			trust: 'unverified',
			source: source === 'policy' ? 'policy' : 'local',
		})
	}
	return null
}

/** Pick the brand in force: the machine-wide one, then the person's own signed pack, then a local file. */
export function resolveBrand(options: ResolveBrandOptions): BrandResolution {
	const env = options.env ?? process.env
	if (env.NAMZU_BRAND === 'off') return { brand: null, problems: [] }
	const keys = options.keys ?? brandTrustedKeys(env)
	const problems: string[] = []
	const places: [string, BrandSource][] = [
		[options.policyDir ?? brandPolicyDir(env, options.platform), 'policy'],
		[join(options.home, BRAND_DIR), 'pack'],
	]
	for (const [dir, source] of places) {
		if (!existsSync(dir)) continue
		try {
			const brand = fromFolder(dir, source, keys)
			if (brand) return { brand, problems }
		} catch (e) {
			problems.push(
				`${source === 'policy' ? 'The machine-wide brand' : 'The brand pack'} is not used: ${(e as Error).message}`,
			)
		}
	}
	return { brand: null, problems }
}
