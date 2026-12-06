import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	SAMPLE_SVG,
	buildBrandPackFiles,
	makeTestKey,
	sampleBrandManifest,
	writePackFolder,
} from './__fixtures__/build-pack.js'
import {
	BRAND_PUBLISHER_KEYS,
	type BrandKey,
	type BrandPackError,
	brandAboutLines,
	brandAgentName,
	brandName,
	brandPolicyDir,
	brandShortName,
	brandText,
	brandTrustedKeys,
	checkBrandImage,
	parseBrandManifest,
	readPackFolder,
	resolveBrand,
	truncateBrandName,
	verifyBrandFiles,
} from './index.js'

const key = makeTestKey()
const trusted: BrandKey[] = [
	{ id: key.id, publisher: '*', idPrefixes: [''], publicKey: key.publicB64, dev: true },
]
const scratch = () => mkdtempSync(join(tmpdir(), 'brand-test-'))

const manifestWith = (patch: Record<string, unknown>, brandPatch: Record<string, unknown> = {}) => {
	const m = sampleBrandManifest(key, patch) as Record<string, unknown>
	m.brand = { ...(m.brand as object), ...brandPatch }
	return JSON.stringify(m)
}

describe('parseBrandManifest', () => {
	it('accepts the sample pack', () => {
		const r = parseBrandManifest(JSON.stringify(sampleBrandManifest(key)))
		expect(r.ok).toBe(true)
	})

	it('refuses every key that would run or reach something, by name', () => {
		for (const k of ['entry', 'contributes', 'permissions', 'network', 'process', 'licensing']) {
			const r = parseBrandManifest(manifestWith({ [k]: {} }))
			expect(r.ok).toBe(false)
			if (!r.ok)
				expect(r.issues.some((i) => i.path === k && /data only/.test(i.message))).toBe(true)
		}
	})

	it('refuses an unknown key but lets x- keys through', () => {
		expect(parseBrandManifest(manifestWith({ surprise: 1 })).ok).toBe(false)
		expect(parseBrandManifest(manifestWith({ 'x-note': 1 })).ok).toBe(true)
	})

	it('checks the kind, id, version and signing block', () => {
		const r = parseBrandManifest(
			manifestWith({ kind: 'extension', id: 'nope', version: '1', signing: {} }),
		)
		expect(r.ok).toBe(false)
		if (!r.ok)
			expect(r.issues.map((i) => i.path)).toEqual(
				expect.arrayContaining(['kind', 'id', 'version', 'signing.publisherKeyId']),
			)
	})

	it('bounds the text fields and refuses markup, control characters and spoofed About words', () => {
		const bad = (brandPatch: Record<string, unknown>) =>
			parseBrandManifest(manifestWith({}, brandPatch)).ok
		expect(bad({ productName: '' })).toBe(false)
		expect(bad({ productName: 'x'.repeat(41) })).toBe(false)
		expect(bad({ shortName: 'x'.repeat(17) })).toBe(false)
		expect(bad({ productName: '<b>Hi</b>' })).toBe(false)
		expect(bad({ productName: 'A\nB' })).toBe(false)
		expect(bad({ productName: ' padded' })).toBe(false)
		expect(bad({ aboutText: 'Verified by Someone Else' })).toBe(false)
		expect(bad({ aboutText: 'two\nlines are fine' })).toBe(true)
		expect(bad({ legalFooter: 'a\nb' })).toBe(false)
		expect(bad({ productName: 7 })).toBe(false)
	})

	it('accepts only https and mailto addresses', () => {
		const ok = (supportUrl: string) => parseBrandManifest(manifestWith({}, { supportUrl })).ok
		expect(ok('https://dtharness.example/help')).toBe(true)
		expect(ok('mailto:help@dtharness.example')).toBe(true)
		expect(ok('http://dtharness.example')).toBe(false)
		expect(ok('javascript:alert(1)')).toBe(false)
		expect(ok('file:///etc/passwd')).toBe(false)
	})

	it('checks the accent: six hex digits and enough contrast on light and dark', () => {
		const ok = (accent: unknown) => parseBrandManifest(manifestWith({}, { accent })).ok
		expect(ok('#1a6dff')).toBe(true)
		expect(ok('#ffee00')).toBe(false)
		expect(ok('#101010')).toBe(false)
		expect(ok('blue')).toBe(false)
		expect(ok('#1A6DFF')).toBe(false)
		const r = parseBrandManifest(manifestWith({}, { accent: '#ffee00' }))
		if (!r.ok) expect(r.issues[0]?.message).toMatch(/contrast/)
	})

	it('accepts image paths inside the pack only', () => {
		const ok = (wordmark: string) => parseBrandManifest(manifestWith({}, { wordmark })).ok
		expect(ok('brand/wordmark.svg')).toBe(true)
		expect(ok('../x.svg')).toBe(false)
		expect(ok('/etc/x.svg')).toBe(false)
		expect(ok('brand/wordmark.gif')).toBe(false)
	})

	it('refuses bad bytes: size, encoding, JSON, non-object', () => {
		expect(parseBrandManifest(Buffer.alloc(70000, 32)).ok).toBe(false)
		expect(parseBrandManifest(Buffer.from([0xff, 0xfe, 0xfd])).ok).toBe(false)
		expect(parseBrandManifest('{').ok).toBe(false)
		expect(parseBrandManifest('[]').ok).toBe(false)
	})

	it('an unsigned manifest needs no id, publisher or signing', () => {
		const r = parseBrandManifest(
			JSON.stringify({
				manifestVersion: 1,
				kind: 'brand',
				tenant: 'T',
				brand: { productName: 'P' },
			}),
			{ unsigned: true },
		)
		expect(r.ok).toBe(true)
		expect(
			parseBrandManifest(
				JSON.stringify({
					manifestVersion: 1,
					kind: 'brand',
					tenant: 'T',
					brand: { productName: 'P' },
				}),
			).ok,
		).toBe(false)
	})
})

describe('checkBrandImage', () => {
	const png = (w: number, h: number, size = 40) => {
		const b = Buffer.alloc(size)
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b)
		b.write('IHDR', 12, 'ascii')
		b.writeUInt32BE(w, 16)
		b.writeUInt32BE(h, 20)
		return b
	}
	it('takes a small svg and a small png', () => {
		expect(checkBrandImage('a.svg', Buffer.from(SAMPLE_SVG)).ok).toBe(true)
		const r = checkBrandImage('a.png', png(200, 40))
		expect(r.ok && r.width).toBe(200)
	})
	it('refuses what runs, loads, or is too big', () => {
		for (const s of [
			'<svg><script>1</script></svg>',
			'<svg onload="x()"></svg>',
			'<svg/onload="x()"></svg>',
			'<svg xmlns="http://www.w3.org/2000/svg"\nonload="x()"></svg>',
			'<svg><image href="https://x/y.png"/></svg>',
			'<svg><style>@import "x";</style></svg>',
			'<svg><foreignObject/></svg>',
			'not an svg',
		])
			expect(checkBrandImage('a.svg', Buffer.from(s)).ok).toBe(false)
		expect(checkBrandImage('a.svg', Buffer.from(`<svg>${' '.repeat(33000)}</svg>`)).ok).toBe(false)
		expect(checkBrandImage('a.png', png(2000, 10)).ok).toBe(false)
		expect(checkBrandImage('a.png', png(0, 10)).ok).toBe(false)
		expect(checkBrandImage('a.png', Buffer.from('nope'.repeat(20))).ok).toBe(false)
		expect(checkBrandImage('a.png', png(10, 10, 130 * 1024)).ok).toBe(false)
	})
})

describe('verifyBrandFiles', () => {
	const refused = (
		files: Map<string, { bytes: Buffer }>,
		code: string,
		keys: BrandKey[] = trusted,
	) => {
		try {
			verifyBrandFiles(files, keys)
		} catch (e) {
			expect((e as BrandPackError).code).toBe(code)
			return
		}
		throw new Error('expected a refusal')
	}

	it('verifies a signed pack', () => {
		const v = verifyBrandFiles(buildBrandPackFiles(key), trusted)
		expect(v.manifest.brand.productName).toBe('DT Harness')
		expect(v.dev).toBe(true)
	})
	it('refuses a pack signed by an unknown key', () => {
		refused(buildBrandPackFiles(makeTestKey('dev-other')), 'untrusted-publisher')
	})
	it('refuses a changed manifest, a changed logo, an unlisted file and a missing file', () => {
		const a = buildBrandPackFiles(key)
		a.set('namzu-extension.json', {
			bytes: Buffer.from(
				`${a.get('namzu-extension.json')?.bytes.toString().replace('DT Harness Ltd', 'Evil')}`,
			),
		})
		refused(a, 'tampered')
		const b = buildBrandPackFiles(key)
		b.set('brand/logo.svg', { bytes: Buffer.from(`${SAMPLE_SVG} `) })
		refused(b, 'tampered')
		const c = buildBrandPackFiles(key)
		c.set('extra.txt', { bytes: Buffer.from('x') })
		refused(c, 'tampered')
		const d = buildBrandPackFiles(key)
		d.delete('brand/logo.svg')
		refused(d, 'tampered')
	})
	it('refuses a pack with a missing part or a malformed signature', () => {
		const a = buildBrandPackFiles(key)
		a.delete('signatures/manifest.sig')
		refused(a, 'bad-package')
		const b = buildBrandPackFiles(key)
		b.set('signatures/manifest.sig', { bytes: Buffer.from('{}\n') })
		refused(b, 'bad-package')
		const c = buildBrandPackFiles(key)
		c.set('signatures/manifest.sig', { bytes: Buffer.from('nope') })
		refused(c, 'bad-package')
	})
	it('refuses a manifest that carries code, even when signed', () => {
		refused(
			buildBrandPackFiles(key, sampleBrandManifest(key, { entry: { process: {} } })),
			'manifest-invalid',
		)
	})
	it('holds a real key to its publisher and id prefix', () => {
		const real = [
			{
				id: key.id,
				publisher: 'cogitave',
				idPrefixes: ['com.cogitave.brand.'],
				publicKey: key.publicB64,
			},
		]
		expect(verifyBrandFiles(buildBrandPackFiles(key), real).dev).toBe(false)
		refused(
			buildBrandPackFiles(key, sampleBrandManifest(key, { id: 'com.other.brand.x' })),
			'untrusted-publisher',
			real,
		)
		refused(
			buildBrandPackFiles(
				key,
				sampleBrandManifest(key, { publisher: { id: 'other', name: 'O', contact: 'o@o.example' } }),
			),
			'untrusted-publisher',
			real,
		)
		refused(
			buildBrandPackFiles(
				key,
				sampleBrandManifest(key, {
					signing: {
						publisherKeyId: 'someone-else',
						manifestSignature: 'signatures/manifest.sig',
						files: 'files.sha256.json',
					},
				}),
			),
			'untrusted-publisher',
			real,
		)
	})
	it('trusts a test key only with both dev variables', () => {
		expect(brandTrustedKeys({}).map((k) => k.id)).toEqual(BRAND_PUBLISHER_KEYS.map((k) => k.id))
		expect(brandTrustedKeys({ NAMZU_EXTENSION_DEV: '1' }).length).toBe(1)
		const env = {
			NAMZU_EXTENSION_DEV: '1',
			NAMZU_EXTENSION_TEST_PUBLIC_KEY: `${key.id}:${key.publicB64}`,
		}
		expect(brandTrustedKeys(env).some((k) => k.dev)).toBe(true)
		expect(
			brandTrustedKeys({ ...env, NAMZU_EXTENSION_TEST_PUBLIC_KEY: 'dev-x:bad' }).some((k) => k.dev),
		).toBe(false)
		expect(brandTrustedKeys({ ...env, NAMZU_EXTENSION_TEST_PUBLIC_KEY: 'nocolon' }).length).toBe(1)
	})
})

describe('resolveBrand', () => {
	const env = {
		NAMZU_EXTENSION_DEV: '1',
		NAMZU_EXTENSION_TEST_PUBLIC_KEY: `${key.id}:${key.publicB64}`,
	}
	const noPolicy = (home: string) => join(home, 'no-policy')

	it('is no brand when nothing is installed or the switch is off', () => {
		const home = scratch()
		expect(resolveBrand({ home, env, policyDir: noPolicy(home) })).toEqual({
			brand: null,
			problems: [],
		})
		expect(resolveBrand({ home, env: { NAMZU_BRAND: 'off' } }).brand).toBeNull()
	})

	it('reads a signed pack and labels it verified', () => {
		const home = scratch()
		writePackFolder(join(home, 'brand', 'pack'), buildBrandPackFiles(key))
		const { brand, problems } = resolveBrand({ home, env, policyDir: noPolicy(home) })
		expect(problems).toEqual([])
		expect(brand).toMatchObject({
			productName: 'DT Harness',
			trust: 'signed',
			verifiedBy: 'Cogitave',
			source: 'pack',
			accentText: '#000000',
		})
		expect(brand?.wordmark?.dataUrl).toMatch(/^data:image\/svg\+xml;base64,/)
		expect(brandAboutLines(brand)).toEqual([
			'Branded by DT Harness Ltd · verified by Cogitave',
			'Built on Namzu',
		])
	})

	it('drops a tampered pack with a reason, and falls back to no brand', () => {
		const home = scratch()
		const files = buildBrandPackFiles(key)
		files.set('brand/logo.svg', { bytes: Buffer.from(`${SAMPLE_SVG} `) })
		writePackFolder(join(home, 'brand', 'pack'), files)
		const r = resolveBrand({ home, env, policyDir: noPolicy(home) })
		expect(r.brand).toBeNull()
		expect(r.problems[0]).toMatch(/changed after it was signed/)
	})

	it('reads an unsigned local brand.json with its images and labels it not verified', () => {
		const home = scratch()
		mkdirSync(join(home, 'brand', 'img'), { recursive: true })
		writeFileSync(join(home, 'brand', 'img', 'w.svg'), SAMPLE_SVG)
		writeFileSync(
			join(home, 'brand', 'brand.json'),
			JSON.stringify({
				manifestVersion: 1,
				kind: 'brand',
				tenant: 'Demo Co',
				brand: { productName: 'DT Harness', wordmark: 'img/w.svg' },
			}),
		)
		const { brand } = resolveBrand({ home, env: {}, policyDir: noPolicy(home) })
		expect(brand).toMatchObject({
			trust: 'unverified',
			source: 'local',
			shortName: 'DT Harness',
			agentName: 'DT Harness',
		})
		expect(brandAboutLines(brand)[0]).toBe('Custom brand (not verified)')
	})

	it('refuses a local file that names a missing image or breaks a rule', () => {
		const home = scratch()
		mkdirSync(join(home, 'brand'), { recursive: true })
		writeFileSync(
			join(home, 'brand', 'brand.json'),
			JSON.stringify({
				manifestVersion: 1,
				kind: 'brand',
				tenant: 'T',
				brand: { productName: 'P', logo: 'nope.svg' },
			}),
		)
		expect(resolveBrand({ home, env: {}, policyDir: noPolicy(home) }).problems[0]).toMatch(
			/not there/,
		)
		writeFileSync(
			join(home, 'brand', 'brand.json'),
			JSON.stringify({
				manifestVersion: 1,
				kind: 'brand',
				tenant: 'T',
				brand: { productName: '' },
				entry: {},
			}),
		)
		expect(resolveBrand({ home, env: {}, policyDir: noPolicy(home) }).problems[0]).toMatch(
			/refused/,
		)
	})

	it('lets the machine-wide folder win over the person, and removal restores no brand', () => {
		const home = scratch()
		const policy = scratch()
		writePackFolder(join(home, 'brand', 'pack'), buildBrandPackFiles(key))
		writeFileSync(
			join(policy, 'brand.json'),
			JSON.stringify({
				manifestVersion: 1,
				kind: 'brand',
				tenant: 'IT',
				brand: { productName: 'Company Assistant' },
			}),
		)
		expect(resolveBrand({ home, env, policyDir: policy }).brand?.productName).toBe(
			'Company Assistant',
		)
		expect(resolveBrand({ home, env, policyDir: policy }).brand?.source).toBe('policy')
		expect(resolveBrand({ home, env, policyDir: noPolicy(home) }).brand?.productName).toBe(
			'DT Harness',
		)
	})

	it("falls through a broken machine-wide folder to the person's pack", () => {
		const home = scratch()
		const policy = scratch()
		writePackFolder(join(home, 'brand', 'pack'), buildBrandPackFiles(key))
		writeFileSync(join(policy, 'brand.json'), '{')
		const r = resolveBrand({ home, env, policyDir: policy })
		expect(r.brand?.productName).toBe('DT Harness')
		expect(r.problems[0]).toMatch(/machine-wide/)
	})

	it('refuses a pack folder that holds a link or too much', () => {
		const dir = scratch()
		writeFileSync(join(dir, 'a'), 'x')
		symlinkSync(join(dir, 'a'), join(dir, 'b'))
		expect(() => readPackFolder(dir)).toThrow(/link/)
		const big = scratch()
		for (let i = 0; i < 65; i++) writeFileSync(join(big, `f${i}`), 'x')
		expect(() => readPackFolder(big)).toThrow(/larger/)
	})

	it('names the machine-wide folder for each system', () => {
		expect(brandPolicyDir({ NAMZU_BRAND_POLICY_DIR: '/x' })).toBe('/x')
		expect(brandPolicyDir({ ProgramData: 'D:\\PD' }, 'win32')).toMatch(/Namzu/)
		expect(brandPolicyDir({}, 'win32')).toMatch(/ProgramData/)
		expect(brandPolicyDir({}, 'darwin')).toMatch(/Library/)
		expect(brandPolicyDir({}, 'linux')).toBe('/etc/namzu/brand')
	})
})

describe('brand words', () => {
	const brand = resolveBrandFor('DT Harness')
	function resolveBrandFor(productName: string) {
		const home = scratch()
		mkdirSync(join(home, 'brand'), { recursive: true })
		writeFileSync(
			join(home, 'brand', 'brand.json'),
			JSON.stringify({
				manifestVersion: 1,
				kind: 'brand',
				tenant: 'T',
				brand: { productName, shortName: 'DTH' },
			}),
		)
		return resolveBrand({ home, env: {}, policyDir: join(home, 'x') }).brand
	}
	it('names come from one place, with Namzu as the default', () => {
		expect(brandName(null)).toBe('Namzu')
		expect(brandName(brand)).toBe('DT Harness')
		expect(brandShortName(brand)).toBe('DTH')
		expect(brandAgentName(brand)).toBe('DT Harness')
		expect(brandAgentName(undefined)).toBe('Namzu')
		expect(brandShortName(null)).toBe('Namzu')
		expect(brandAboutLines(null)).toEqual([])
	})
	it('rewrites the product name in a sentence and leaves paths, packages and commands', () => {
		expect(brandText('Namzu could not open its window.', brand)).toBe(
			'DT Harness could not open its window.',
		)
		expect(brandText('Open Namzu', brand)).toBe('Open DT Harness')
		expect(brandText('NAMZU', brand)).toBe('DT HARNESS')
		expect(brandText('Settings for Namzu, and Namzu.', brand)).toBe(
			'Settings for DT Harness, and DT Harness.',
		)
		for (const keep of [
			'~/.namzu/config',
			'@namzu/cli',
			'run namzu now',
			'namzu-ext://x',
			'Namzu_home',
			'C:\\Users\\Namzu\\x',
			'https://namzu.dev/Namzu/x',
			'Namzu.exe',
			'see Namzu/logs',
		])
			expect(brandText(keep, brand)).toBe(keep)
		expect(brandText('Namzu is Namzu', null)).toBe('Namzu is Namzu')
		expect(brandText('no name here', brand)).toBe('no name here')
	})
	it('cuts a long name for a narrow slot', () => {
		expect(truncateBrandName('Short', 10)).toBe('Short')
		expect(truncateBrandName('A very long product name', 10)).toBe('A very lo…')
		expect(Array.from(truncateBrandName('ÇöğüşİÇöğüşİÇ', 5)).length).toBe(5)
	})
})
