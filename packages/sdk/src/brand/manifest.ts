import { ACCENT_MIN_CONTRAST, ACCENT_SURFACES, accentTextFor, contrastRatio } from './text.js'

/**
 * A brand pack's manifest: `namzu-extension.json` with `"kind": "brand"`. It is data only. A key that
 * would start a process, ask for a permission, reach the network or add a page is refused by name,
 * because a pack changes what the product is called and nothing else.
 */

export const BRAND_MANIFEST_MAX_BYTES = 64 * 1024
export const SVG_MAX_BYTES = 32 * 1024
export const PNG_MAX_BYTES = 128 * 1024
export const PNG_MAX_SIDE = 1024

export interface BrandIssue {
	readonly path: string
	readonly message: string
}

export interface BrandFields {
	readonly productName: string
	readonly shortName?: string
	readonly agentName?: string
	/** Path of a wordmark image inside the pack (SVG or PNG). */
	readonly wordmark?: string
	/** Path of a square logo (SVG or PNG), used where only a mark fits. */
	readonly logo?: string
	readonly accent?: string
	readonly aboutText?: string
	readonly supportUrl?: string
	readonly legalFooter?: string
}

export interface BrandManifest {
	readonly manifestVersion: 1
	readonly kind: 'brand'
	readonly id?: string
	readonly version?: string
	readonly publisher?: { readonly id: string; readonly name: string; readonly contact: string }
	readonly tenant: string
	readonly brand: BrandFields
	readonly signing?: {
		readonly publisherKeyId: string
		readonly manifestSignature: string
		readonly files: string
	}
}

export type ParsedBrandManifest =
	| { readonly ok: true; readonly manifest: BrandManifest }
	| { readonly ok: false; readonly issues: BrandIssue[] }

const ID = /^com\.[a-z0-9]+(?:-[a-z0-9]+)*\.brand\.[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEMVER = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/
const IMAGE_PATH = /^(?!\/)(?!.*\.\.)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.(?:svg|png)$/
const HEX = /^#[0-9a-f]{6}$/
const KEY_ID = /^[a-z0-9][a-z0-9-]{2,39}$/

/** Keys that exist in a running extension and are never allowed in a pack, so the refusal can say why. */
const CODE_KEYS = [
	'entry',
	'contributes',
	'permissions',
	'network',
	'files',
	'produces',
	'privacy',
	'legal',
	'licensing',
	'resources',
	'updates',
	'engines',
	'platforms',
	'background',
	'management',
	'ui',
	'process',
]

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
const CONTROL = /[\u0000-\u001f\u007f]/
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
const CONTROL_KEEP_NEWLINE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const MARKUP = /<\s*[A-Za-z/!?]|&#?\w+;/
const IMPERSONATION = /verified\s+by|branded\s+by|built\s+on\s+namzu/i

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v)

function text(
	issues: BrandIssue[],
	path: string,
	value: unknown,
	min: number,
	max: number,
	opts: { multiline?: boolean; impersonation?: boolean } = {},
): string | undefined {
	if (typeof value !== 'string') {
		issues.push({ path, message: 'must be text' })
		return undefined
	}
	const s = value.normalize('NFC')
	const len = Array.from(s).length
	if (len < min || len > max) {
		issues.push({
			path,
			message: `must be ${min === max ? min : `${min} to ${max}`} characters, not ${len}`,
		})
		return undefined
	}
	if (opts.multiline ? CONTROL_KEEP_NEWLINE.test(s) : CONTROL.test(s)) {
		issues.push({ path, message: 'must not contain control characters or line breaks' })
		return undefined
	}
	if (MARKUP.test(s)) {
		issues.push({ path, message: 'must be plain words: markup is not allowed' })
		return undefined
	}
	if (opts.impersonation !== false && IMPERSONATION.test(s)) {
		issues.push({
			path,
			message:
				'must not use the words Namzu puts in About itself ("verified by", "branded by", "built on")',
		})
		return undefined
	}
	if (s !== s.trim()) {
		issues.push({ path, message: 'must not start or end with a space' })
		return undefined
	}
	return s
}

function url(issues: BrandIssue[], path: string, value: unknown): string | undefined {
	const s = text(issues, path, value, 8, 200, { impersonation: false })
	if (s === undefined) return undefined
	if (/^https:\/\/[^\s/]+\.[^\s/]+/.test(s) || /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return s
	issues.push({ path, message: 'must be an https:// address or a mailto: address' })
	return undefined
}

/** Parse and validate a brand manifest strictly; every refusal names the path and the fix. */
export function parseBrandManifest(
	bytes: Uint8Array | string,
	opts: { unsigned?: boolean } = {},
): ParsedBrandManifest {
	const buf = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes)
	const fail = (message: string): ParsedBrandManifest => ({
		ok: false,
		issues: [{ path: '', message }],
	})
	if (buf.length > BRAND_MANIFEST_MAX_BYTES) return fail('the brand manifest is larger than 64 KiB')
	let raw: unknown
	try {
		raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf))
	} catch (e) {
		return fail(`the brand manifest is not valid UTF-8 JSON: ${(e as Error).message}`)
	}
	if (!isObj(raw)) return fail('the brand manifest must be a JSON object')
	const issues: BrandIssue[] = []
	const allowed = new Set([
		'manifestVersion',
		'kind',
		'id',
		'version',
		'publisher',
		'tenant',
		'brand',
		'signing',
		'$schema',
	])
	for (const key of Object.keys(raw)) {
		if (allowed.has(key)) continue
		if (CODE_KEYS.includes(key))
			issues.push({
				path: key,
				message: `a brand pack is data only: "${key}" is refused (it would run or reach something)`,
			})
		else if (!key.startsWith('x-'))
			issues.push({ path: key, message: 'is not a key of a brand pack' })
	}
	if (raw.manifestVersion !== 1) issues.push({ path: 'manifestVersion', message: 'must be 1' })
	if (raw.kind !== 'brand') issues.push({ path: 'kind', message: 'must be "brand"' })
	const signed = !opts.unsigned
	if (signed || raw.id !== undefined) {
		if (typeof raw.id !== 'string' || !ID.test(raw.id) || raw.id.length > 100)
			issues.push({
				path: 'id',
				message: 'must look like com.cogitave.brand.<tenant> (lowercase letters, digits, hyphens)',
			})
	}
	if (signed || raw.version !== undefined) {
		if (typeof raw.version !== 'string' || !SEMVER.test(raw.version))
			issues.push({ path: 'version', message: 'must be a version like 1.0.0' })
	}
	if (signed || raw.publisher !== undefined) {
		const p = raw.publisher
		if (!isObj(p))
			issues.push({ path: 'publisher', message: 'must be an object with id, name and contact' })
		else {
			for (const key of Object.keys(p))
				if (!['id', 'name', 'contact'].includes(key))
					issues.push({ path: `publisher.${key}`, message: 'is not allowed' })
			if (typeof p.id !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(p.id))
				issues.push({ path: 'publisher.id', message: 'must be a short lowercase id' })
			text(issues, 'publisher.name', p.name, 1, 80, { impersonation: false })
			text(issues, 'publisher.contact', p.contact, 3, 120, { impersonation: false })
		}
	}
	const tenant = text(issues, 'tenant', raw.tenant, 1, 60)
	const b = raw.brand
	let brand: BrandFields | undefined
	if (!isObj(b)) issues.push({ path: 'brand', message: 'must be an object' })
	else {
		for (const key of Object.keys(b))
			if (
				![
					'productName',
					'shortName',
					'agentName',
					'wordmark',
					'logo',
					'accent',
					'aboutText',
					'supportUrl',
					'legalFooter',
				].includes(key)
			)
				issues.push({
					path: `brand.${key}`,
					message: CODE_KEYS.includes(key) ? 'a brand pack is data only' : 'is not a brand field',
				})
		const productName = text(issues, 'brand.productName', b.productName, 1, 40)
		const shortName =
			b.shortName === undefined ? undefined : text(issues, 'brand.shortName', b.shortName, 1, 16)
		const agentName =
			b.agentName === undefined ? undefined : text(issues, 'brand.agentName', b.agentName, 1, 40)
		const aboutText =
			b.aboutText === undefined
				? undefined
				: text(issues, 'brand.aboutText', b.aboutText, 1, 400, { multiline: true })
		const legalFooter =
			b.legalFooter === undefined
				? undefined
				: text(issues, 'brand.legalFooter', b.legalFooter, 1, 200)
		const supportUrl =
			b.supportUrl === undefined ? undefined : url(issues, 'brand.supportUrl', b.supportUrl)
		let accent: string | undefined
		if (b.accent !== undefined) {
			if (typeof b.accent !== 'string' || !HEX.test(b.accent))
				issues.push({
					path: 'brand.accent',
					message: 'must be a colour like #1a6dff (six lowercase hex digits)',
				})
			else {
				const low = Math.min(
					contrastRatio(b.accent, ACCENT_SURFACES.light),
					contrastRatio(b.accent, ACCENT_SURFACES.dark),
				)
				if (low < ACCENT_MIN_CONTRAST)
					issues.push({
						path: 'brand.accent',
						message: `has contrast ${low.toFixed(2)}:1 on the lightest or darkest surface; it needs at least ${ACCENT_MIN_CONTRAST}:1 on both (a mid-tone colour)`,
					})
				else accent = b.accent
			}
		}
		const image = (key: 'wordmark' | 'logo'): string | undefined => {
			const v = b[key]
			if (v === undefined) return undefined
			if (typeof v !== 'string' || !IMAGE_PATH.test(v)) {
				issues.push({
					path: `brand.${key}`,
					message: 'must be a relative path to an .svg or .png file inside the pack',
				})
				return undefined
			}
			return v
		}
		const wordmark = image('wordmark')
		const logo = image('logo')
		if (productName !== undefined)
			brand = {
				productName,
				...(shortName !== undefined ? { shortName } : {}),
				...(agentName !== undefined ? { agentName } : {}),
				...(wordmark !== undefined ? { wordmark } : {}),
				...(logo !== undefined ? { logo } : {}),
				...(accent !== undefined ? { accent } : {}),
				...(aboutText !== undefined ? { aboutText } : {}),
				...(supportUrl !== undefined ? { supportUrl } : {}),
				...(legalFooter !== undefined ? { legalFooter } : {}),
			}
	}
	if (signed || raw.signing !== undefined) {
		const s = raw.signing
		if (!isObj(s)) issues.push({ path: 'signing', message: 'must be an object' })
		else {
			if (typeof s.publisherKeyId !== 'string' || !KEY_ID.test(s.publisherKeyId))
				issues.push({ path: 'signing.publisherKeyId', message: 'must be a key id' })
			if (s.manifestSignature !== 'signatures/manifest.sig')
				issues.push({
					path: 'signing.manifestSignature',
					message: 'must be signatures/manifest.sig',
				})
			if (s.files !== 'files.sha256.json')
				issues.push({ path: 'signing.files', message: 'must be files.sha256.json' })
		}
	}
	if (issues.length > 0 || !brand || tenant === undefined) return { ok: false, issues }
	return { ok: true, manifest: { ...(raw as unknown as BrandManifest), tenant, brand } }
}

export { accentTextFor }

/** What a pack's image has to be, read from its bytes: a small SVG that runs nothing, or a small PNG. */
export function checkBrandImage(
	path: string,
	bytes: Uint8Array,
):
	| { ok: true; mime: 'image/svg+xml' | 'image/png'; width?: number; height?: number }
	| { ok: false; message: string } {
	const buf = Buffer.from(bytes)
	if (path.endsWith('.svg')) {
		if (buf.length > SVG_MAX_BYTES) return { ok: false, message: `${path} is larger than 32 KiB` }
		const s = buf.toString('utf8')
		if (!/<svg[\s>]/i.test(s)) return { ok: false, message: `${path} is not an SVG` }
		if (
			/<\s*script|[\s/\"']on[a-z]+\s*=|<\s*foreignObject|<\s*image|<\s*use[\s>]|(?:href|src)\s*=|@import|url\(\s*["']?\s*(?:https?:|\/\/|data:)|<!ENTITY|<!DOCTYPE/i.test(
				s,
			)
		)
			return {
				ok: false,
				message: `${path} holds something that runs or loads (script, handler, link, embedded image)`,
			}
		return { ok: true, mime: 'image/svg+xml' }
	}
	if (buf.length > PNG_MAX_BYTES) return { ok: false, message: `${path} is larger than 128 KiB` }
	const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
	if (
		buf.length < 33 ||
		!buf.subarray(0, 8).equals(sig) ||
		buf.toString('ascii', 12, 16) !== 'IHDR'
	)
		return { ok: false, message: `${path} is not a PNG` }
	const width = buf.readUInt32BE(16)
	const height = buf.readUInt32BE(20)
	if (width < 1 || height < 1 || width > PNG_MAX_SIDE || height > PNG_MAX_SIDE)
		return {
			ok: false,
			message: `${path} is ${width}x${height}; the longest side may be ${PNG_MAX_SIDE}`,
		}
	return { ok: true, mime: 'image/png', width, height }
}
