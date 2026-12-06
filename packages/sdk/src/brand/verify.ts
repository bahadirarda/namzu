import { createHash, createPublicKey, verify as edVerify } from 'node:crypto'
import { type BrandManifest, checkBrandImage, parseBrandManifest } from './manifest.js'
import { type BrandImage, type ResolvedBrand, accentTextFor } from './text.js'

/**
 * Reading a brand pack: the signature first, then the manifest, then every file against the signed
 * hash list. The format is the extension package's (`namzu-extension/1` statement, Ed25519, a hash list),
 * so one signing tool signs both; a pack is read from a folder of its files, never from an archive here.
 */

export interface BrandKey {
	readonly id: string
	readonly publisher: string
	readonly idPrefixes: readonly string[]
	readonly publicKey: string
	readonly dev?: boolean
}

/**
 * The publisher keys a brand pack may be signed by. This is the same key the extension platform
 * trusts; `packages/cli` holds a test that keeps the two lists equal.
 */
export const BRAND_PUBLISHER_KEYS: readonly BrandKey[] = [
	{
		id: 'cogitave-2026',
		publisher: 'cogitave',
		idPrefixes: ['com.cogitave.brand.'],
		publicKey: 'oJsXwUHBMxv7izC/fk97c0P/8j//Mp2gUS65mnUl6Xg=',
	},
]

/** The name About shows for the party that vouches for a signed pack. */
export const BRAND_VOUCHER = 'Cogitave'

export type PackFiles = ReadonlyMap<string, { readonly bytes: Buffer }>

export const BRAND_MANIFEST_FILE = 'namzu-extension.json'
export const BRAND_LIST_FILE = 'files.sha256.json'
export const BRAND_SIGNATURE_FILE = 'signatures/manifest.sig'

export class BrandPackError extends Error {
	constructor(
		readonly code: 'bad-package' | 'untrusted-publisher' | 'tampered' | 'manifest-invalid',
		message: string,
	) {
		super(message)
		this.name = 'BrandPackError'
	}
}

const sha256Hex = (data: Uint8Array | string): string =>
	createHash('sha256').update(data).digest('hex')

function canon(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`
	if (value && typeof value === 'object') {
		const r = value as Record<string, unknown>
		return `{${Object.keys(r)
			.sort()
			.filter((k) => r[k] !== undefined)
			.map((k) => `${JSON.stringify(k)}:${canon(r[k])}`)
			.join(',')}}`
	}
	return JSON.stringify(value)
}

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

function keyFromRaw(base64: string) {
	const raw = Buffer.from(base64, 'base64')
	if (raw.length !== 32) throw new Error('an Ed25519 public key is 32 bytes')
	return createPublicKey({
		key: Buffer.concat([SPKI_ED25519_PREFIX, raw]),
		format: 'der',
		type: 'spki',
	})
}

/** The keys this process trusts for a brand pack; a test key only with both extension dev variables. */
export function brandTrustedKeys(
	env: NodeJS.ProcessEnv = process.env,
	compiled: readonly BrandKey[] = BRAND_PUBLISHER_KEYS,
): BrandKey[] {
	const keys = compiled.filter((k) => !k.id.startsWith('dev-'))
	if (env.NAMZU_EXTENSION_DEV === '1' && env.NAMZU_EXTENSION_TEST_PUBLIC_KEY) {
		const raw = env.NAMZU_EXTENSION_TEST_PUBLIC_KEY
		const at = raw.indexOf(':')
		if (at > 0) {
			const publicKey = raw.slice(at + 1)
			try {
				keyFromRaw(publicKey)
				keys.push({ id: raw.slice(0, at), publisher: '*', idPrefixes: [''], publicKey, dev: true })
			} catch {
				// a malformed test key is ignored: nothing is trusted because of it
			}
		}
	}
	return keys
}

function parseSignature(bytes: Buffer): { keyId: string; signature: Buffer } {
	const bad = (m: string): never => {
		throw new BrandPackError('bad-package', m)
	}
	const text = bytes.toString('utf8')
	let j: Record<string, unknown>
	try {
		j = JSON.parse(text)
	} catch {
		return bad('The signature file is not valid JSON.')
	}
	if (text !== `${canon(j)}\n`) bad('The signature file is not in the compact form.')
	if (Object.keys(j).sort().join(',') !== 'algorithm,keyId,schema,signature')
		bad('The signature file has the wrong fields.')
	if (
		j.schema !== 1 ||
		j.algorithm !== 'ed25519' ||
		typeof j.keyId !== 'string' ||
		typeof j.signature !== 'string'
	)
		bad('The signature file has the wrong values.')
	const signature = Buffer.from(j.signature as string, 'base64')
	if (signature.length !== 64) bad('The signature is not 64 bytes.')
	return { keyId: j.keyId as string, signature }
}

export interface VerifiedBrandPack {
	readonly manifest: BrandManifest
	readonly keyId: string
	readonly dev: boolean
	readonly files: PackFiles
}

/** Verify a pack's files against the trusted keys. Nothing is used from a pack that fails a step. */
export function verifyBrandFiles(
	files: PackFiles,
	trusted: readonly BrandKey[],
): VerifiedBrandPack {
	const need = (name: string): Buffer => {
		const f = files.get(name)
		if (!f) throw new BrandPackError('bad-package', `The pack has no ${name}.`)
		return f.bytes
	}
	const manifestBytes = need(BRAND_MANIFEST_FILE)
	const listBytes = need(BRAND_LIST_FILE)
	const { keyId, signature } = parseSignature(need(BRAND_SIGNATURE_FILE))
	const key = trusted.find((k) => k.id === keyId)
	if (!key)
		throw new BrandPackError(
			'untrusted-publisher',
			`This pack was not signed by a publisher Namzu trusts (key ${keyId}).`,
		)
	const statement = Buffer.from(
		`namzu-extension/1\nmanifest-sha256:${sha256Hex(manifestBytes)}\nfiles-sha256:${sha256Hex(listBytes)}\n`,
		'ascii',
	)
	if (!edVerify(null, statement, keyFromRaw(key.publicKey), signature))
		throw new BrandPackError('tampered', 'This pack was changed after it was signed.')
	const parsed = parseBrandManifest(manifestBytes)
	if (!parsed.ok) {
		const first = parsed.issues[0]
		throw new BrandPackError(
			'manifest-invalid',
			`The brand manifest is refused (${first?.path || 'manifest'}): ${first?.message}`,
		)
	}
	const m = parsed.manifest
	if (m.signing?.publisherKeyId !== keyId)
		throw new BrandPackError(
			'untrusted-publisher',
			'The manifest names a different signing key than the one that signed it.',
		)
	if (!key.dev) {
		if (key.publisher !== m.publisher?.id)
			throw new BrandPackError(
				'untrusted-publisher',
				'The signing key belongs to a different publisher than the manifest names.',
			)
		if (!key.idPrefixes.some((p) => (m.id ?? '').startsWith(p)))
			throw new BrandPackError('untrusted-publisher', `The key may not sign the id ${m.id}.`)
	}
	let list: { schema?: number; files?: Record<string, { sha256: string; size: number }> }
	try {
		list = JSON.parse(listBytes.toString('utf8'))
	} catch {
		throw new BrandPackError('bad-package', 'files.sha256.json is not valid JSON.')
	}
	if (list.schema !== 1 || !list.files || typeof list.files !== 'object')
		throw new BrandPackError('bad-package', 'files.sha256.json has the wrong shape.')
	const covered = (n: string) =>
		n !== BRAND_MANIFEST_FILE && n !== BRAND_LIST_FILE && n !== BRAND_SIGNATURE_FILE
	for (const name of files.keys())
		if (covered(name) && !Object.hasOwn(list.files, name))
			throw new BrandPackError('tampered', `${name} is in the pack but not in the signed list.`)
	for (const [name, want] of Object.entries(list.files)) {
		const f = files.get(name)
		if (!f)
			throw new BrandPackError('tampered', `${name} is in the signed list but not in the pack.`)
		if (f.bytes.length !== want.size || sha256Hex(f.bytes) !== want.sha256)
			throw new BrandPackError('tampered', `${name} was changed after it was signed.`)
	}
	return { manifest: m, keyId, dev: key.dev === true, files }
}

/** The image files the manifest names, read and checked; a bad one refuses the pack. */
export function loadBrandImages(
	m: BrandManifest,
	files: PackFiles,
): { wordmark?: BrandImage; logo?: BrandImage } {
	const out: { wordmark?: BrandImage; logo?: BrandImage } = {}
	for (const key of ['wordmark', 'logo'] as const) {
		const path = m.brand[key]
		if (path === undefined) continue
		const f = files.get(path)
		if (!f)
			throw new BrandPackError(
				'bad-package',
				`${path} is named in the manifest but not in the pack.`,
			)
		const checked = checkBrandImage(path, f.bytes)
		if (!checked.ok) throw new BrandPackError('manifest-invalid', checked.message)
		out[key] = {
			mime: checked.mime,
			dataUrl: `data:${checked.mime};base64,${f.bytes.toString('base64')}`,
			...(checked.width ? { width: checked.width, height: checked.height } : {}),
		}
	}
	return out
}

/** The brand a screen uses, made from a manifest and its images. */
export function toResolvedBrand(
	m: BrandManifest,
	images: { wordmark?: BrandImage; logo?: BrandImage },
	extra: Pick<ResolvedBrand, 'trust' | 'source'> & { verifiedBy?: string },
): ResolvedBrand {
	const b = m.brand
	return {
		productName: b.productName,
		shortName: b.shortName ?? b.productName,
		agentName: b.agentName ?? b.productName,
		tenant: m.tenant,
		...(b.accent ? { accent: b.accent, accentText: accentTextFor(b.accent) } : {}),
		...(b.aboutText ? { aboutText: b.aboutText } : {}),
		...(b.supportUrl ? { supportUrl: b.supportUrl } : {}),
		...(b.legalFooter ? { legalFooter: b.legalFooter } : {}),
		...(images.wordmark ? { wordmark: images.wordmark } : {}),
		...(images.logo ? { logo: images.logo } : {}),
		trust: extra.trust,
		...(extra.verifiedBy ? { verifiedBy: extra.verifiedBy } : {}),
		...(m.id ? { packId: m.id } : {}),
		...(m.version ? { packVersion: m.version } : {}),
		source: extra.source,
	}
}
