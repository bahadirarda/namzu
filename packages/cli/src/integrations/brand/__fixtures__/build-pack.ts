// The same builder as packages/sdk/src/brand/__fixtures__/build-pack.ts. A package does not import another's tests, so the CLI keeps its own copy.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Builds a signed brand pack as a folder of files, for tests and the Desktop end-to-end flow. */

export interface TestKey {
	readonly id: string
	readonly publicB64: string
	readonly privateKey: ReturnType<typeof generateKeyPairSync>['privateKey']
}

export function makeTestKey(id = 'dev-brand'): TestKey {
	const { publicKey, privateKey } = generateKeyPairSync('ed25519')
	const der = publicKey.export({ format: 'der', type: 'spki' })
	return { id, publicB64: der.subarray(der.length - 32).toString('base64'), privateKey }
}

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')

function canon(v: unknown): string {
	if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
	if (v && typeof v === 'object') {
		const r = v as Record<string, unknown>
		return `{${Object.keys(r)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canon(r[k])}`)
			.join(',')}}`
	}
	return JSON.stringify(v)
}

export const SAMPLE_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 32"><rect width="160" height="32" rx="6" fill="#1a6dff"/><text x="80" y="22" font-size="18" font-family="sans-serif" fill="#ffffff" text-anchor="middle">DT Harness</text></svg>'

export function sampleBrandManifest(key: TestKey, patch: Record<string, unknown> = {}) {
	return {
		manifestVersion: 1,
		kind: 'brand',
		id: 'com.cogitave.brand.dtharness',
		version: '1.0.0',
		publisher: { id: 'cogitave', name: 'Cogitave', contact: 'support@cogitave.example' },
		tenant: 'DT Harness Ltd',
		brand: {
			productName: 'DT Harness',
			shortName: 'DT Harness',
			agentName: 'DT Harness',
			wordmark: 'brand/wordmark.svg',
			wordmarkIsFull: true,
			logo: 'brand/logo.svg',
			aboutText: 'DT Harness is the assistant of DT Harness Ltd.',
			supportUrl: 'https://dtharness.example/help',
			legalFooter: 'Copyright DT Harness Ltd.',
		},
		signing: {
			publisherKeyId: key.id,
			manifestSignature: 'signatures/manifest.sig',
			files: 'files.sha256.json',
		},
		...patch,
	}
}

/** Files of a signed pack by relative path. `extra` replaces or adds files before the hash list is made. */
export function buildBrandPackFiles(
	key: TestKey,
	manifest: unknown = sampleBrandManifest(key),
	extra: Record<string, string | Buffer> = {},
): Map<string, { bytes: Buffer }> {
	const content: Record<string, Buffer> = {
		'brand/wordmark.svg': Buffer.from(SAMPLE_SVG),
		'brand/logo.svg': Buffer.from(SAMPLE_SVG),
	}
	for (const [k, v] of Object.entries(extra)) content[k] = Buffer.from(v)
	const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)
	const list = Buffer.from(
		`${canon({
			schema: 1,
			files: Object.fromEntries(
				Object.entries(content).map(([n, b]) => [n, { sha256: sha(b), size: b.length }]),
			),
		})}\n`,
	)
	const statement = Buffer.from(
		`namzu-extension/1\nmanifest-sha256:${sha(manifestBytes)}\nfiles-sha256:${sha(list)}\n`,
		'ascii',
	)
	const sig = Buffer.from(
		`${canon({ schema: 1, algorithm: 'ed25519', keyId: key.id, signature: sign(null, statement, key.privateKey).toString('base64') })}\n`,
	)
	const out = new Map<string, { bytes: Buffer }>()
	out.set('namzu-extension.json', { bytes: manifestBytes })
	out.set('files.sha256.json', { bytes: list })
	out.set('signatures/manifest.sig', { bytes: sig })
	for (const [n, b] of Object.entries(content)) out.set(n, { bytes: b })
	return out
}

export function writePackFolder(dir: string, files: Map<string, { bytes: Buffer }>): void {
	for (const [name, f] of files) {
		const full = join(dir, ...name.split('/'))
		mkdirSync(dirname(full), { recursive: true })
		writeFileSync(full, f.bytes)
	}
}
