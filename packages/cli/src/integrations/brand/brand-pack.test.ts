import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRAND_PUBLISHER_KEYS, resolveBrand } from '@namzu/sdk/brand'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { makeZip } from '../extensions/__fixtures__/package-builder.js'
import { ExtensionHost } from '../extensions/host.js'
import { EXTENSION_PUBLISHER_KEYS } from '../extensions/keys.js'
import { trustedKeys } from '../extensions/keys.js'
import { parseManifest } from '../extensions/manifest.js'
import { validateFolder, validatePackage } from '../extensions/validate.js'
import {
	SAMPLE_SVG,
	buildBrandPackFiles,
	makeTestKey,
	sampleBrandManifest,
} from './__fixtures__/build-pack.js'
import { activeAgentName, activeProductName, forgetActiveBrand } from './active.js'
import { isBrandPackage, removeBrand } from './pack.js'

const key = makeTestKey('dev-brand')
const env = {
	NAMZU_EXTENSION_DEV: '1',
	NAMZU_EXTENSION_TEST_PUBLIC_KEY: `${key.id}:${key.publicB64}`,
	NAMZU_BRAND_POLICY_DIR: '/nonexistent-brand-policy',
}

const zipOf = (files: Map<string, { bytes: Buffer }>): Buffer =>
	makeZip([...files].map(([name, f]) => ({ name, data: f.bytes })) as never)

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'brand-host-'))
	forgetActiveBrand()
})
afterEach(() => {
	removeTempDir(home)
	forgetActiveBrand()
})

const host = () =>
	new ExtensionHost({
		home,
		hostVersion: '1.0.0',
		kind: 'cli',
		env,
		locale: () => 'en',
		compiledKeys: [],
	})

describe('the brand pack as an extension kind', () => {
	it('the two publisher key lists agree, so a pack and an extension have the same signer', () => {
		for (const k of BRAND_PUBLISHER_KEYS) {
			const same = EXTENSION_PUBLISHER_KEYS.find((e) => e.id === k.id)
			expect(same?.publicKey).toBe(k.publicKey)
			expect(same?.publisher).toBe(k.publisher)
			expect(same?.idPrefixes.some((p) => k.idPrefixes.every((q) => q.startsWith(p)))).toBe(true)
		}
	})

	it('is recognised by its kind and is never an extension', () => {
		const files = buildBrandPackFiles(key)
		expect(isBrandPackage(files)).toBe(true)
		expect(
			isBrandPackage(new Map([['namzu-extension.json', { bytes: Buffer.from('{"kind":"x"}') }]])),
		).toBe(false)
		expect(isBrandPackage(new Map())).toBe(false)
		const m = parseManifest(files.get('namzu-extension.json')?.bytes ?? '')
		expect(m.ok).toBe(false)
		if (!m.ok) expect(m.issues[0]?.message).toMatch(/brand pack/)
	})

	it('adds a signed pack, lists it as a brand pack, and applies it from the folder', () => {
		const h = host()
		const r = h.add(zipOf(buildBrandPackFiles(key)))
		expect(r.view).toMatchObject({
			id: 'com.cogitave.brand.dtharness',
			kind: 'brand',
			name: 'DT Harness',
			chip: 'Brand pack',
			enabled: true,
			needs: [],
		})
		expect(r.view.brand).toMatchObject({
			trust: 'signed',
			verifiedBy: 'Cogitave',
			tenant: 'DT Harness Ltd',
		})
		expect(r.disclosure.permissions).toEqual([])
		expect(h.list().map((v) => v.id)).toEqual(['com.cogitave.brand.dtharness'])
		expect(h.view('com.cogitave.brand.dtharness').kind).toBe('brand')
		expect(resolveBrand({ home, env }).brand?.productName).toBe('DT Harness')
		expect(existsSync(join(home, 'brand', 'pack', 'brand', 'logo.svg'))).toBe(true)
	})

	it('survives a new host (an app or engine update) and a reinstall of the extensions folder', () => {
		host().add(zipOf(buildBrandPackFiles(key)))
		expect(host().list()[0]?.kind).toBe('brand')
		expect(resolveBrand({ home, env }).brand?.trust).toBe('signed')
	})

	it('replaces the pack with a higher version', () => {
		const h = host()
		h.add(zipOf(buildBrandPackFiles(key)))
		const next = sampleBrandManifest(key, { version: '1.1.0' }) as {
			brand: Record<string, unknown>
		}
		next.brand.productName = 'DT Harness Pro'
		h.add(zipOf(buildBrandPackFiles(key, next)))
		expect(h.list()[0]).toMatchObject({ name: 'DT Harness Pro', version: '1.1.0' })
	})

	it('refuses a pack signed by a key nobody trusts, and writes nothing', () => {
		const other = makeTestKey('dev-brand-other')
		expect(() => host().add(zipOf(buildBrandPackFiles(other)))).toThrow(/trusts/)
		expect(existsSync(join(home, 'brand'))).toBe(false)
	})

	it('refuses a signed pack that carries code, and a pack with an unsafe logo', () => {
		expect(() =>
			host().add(zipOf(buildBrandPackFiles(key, sampleBrandManifest(key, { entry: {} })))),
		).toThrow(/data only/)
		const bad = buildBrandPackFiles(key, undefined, {
			'brand/logo.svg': '<svg><script>x()</script></svg>',
		})
		expect(() => host().add(zipOf(bad))).toThrow(/runs or loads/)
		expect(existsSync(join(home, 'brand'))).toBe(false)
	})

	it('removing the pack brings Namzu back, by the extension remove path', async () => {
		const h = host()
		h.add(zipOf(buildBrandPackFiles(key)))
		h.checkRemoval('com.cogitave.brand.dtharness')
		await h.remove('com.cogitave.brand.dtharness', false)
		expect(h.list()).toEqual([])
		expect(resolveBrand({ home, env }).brand).toBeNull()
		expect(removeBrand(home)).toBe(false)
	})

	it('a tampered pack on disk is listed as not used, with the reason', () => {
		const h = host()
		h.add(zipOf(buildBrandPackFiles(key)))
		writeFileSync(join(home, 'brand', 'pack', 'brand', 'logo.svg'), `${SAMPLE_SVG} `)
		const v = h.list()[0]
		expect(v).toMatchObject({ kind: 'brand', enabled: false, chip: 'Brand pack (not used)' })
		expect(v?.why).toMatch(/changed after it was signed/)
	})

	it('removes a local unsigned file too, and a pack replaces it', async () => {
		mkdirSync(join(home, 'brand'), { recursive: true })
		writeFileSync(join(home, 'brand', 'brand.json'), '{}')
		host().add(zipOf(buildBrandPackFiles(key)))
		expect(existsSync(join(home, 'brand', 'brand.json'))).toBe(false)
		writeFileSync(join(home, 'brand', 'brand.json'), '{}')
		expect(removeBrand(home)).toBe(true)
		expect(existsSync(join(home, 'brand', 'brand.json'))).toBe(false)
	})

	it('validate does not ask a brand pack, which has no platform, for one in its file name', () => {
		const bytes = zipOf(buildBrandPackFiles(key))
		const named = (f: string) => validatePackage(bytes, trustedKeys(env), f)
		const { id, version } = named('x.nzx')
		const expected = `${id}-${version}.nzx`
		expect(named(expected).warnings).toBeUndefined()
		expect(named(`${id}-${version}-win32-x64.nzx`).warnings).toBeUndefined()
		expect(named(`dist/${id}-${version}-linux-arm64.nzx`).warnings).toBeUndefined()
		expect(named(`C:\\out\\${id}-${version}-darwin-arm64.nzx`).warnings).toBeUndefined()
		for (const wrong of ['x.nzx', `${id}-${version}-any.nzx`, `${id}-${version}-win32.nzx`]) {
			const w = named(wrong).warnings?.join(' ')
			expect(w).toContain(expected)
			expect(w).not.toMatch(/platform/)
		}
	})

	it('validate reads a brand package and a brand folder', () => {
		const pkg = validatePackage(zipOf(buildBrandPackFiles(key)), trustedKeys(env), 'x.nzx')
		expect(pkg).toMatchObject({
			ok: true,
			signature: 'verified with a DEV key',
			id: 'com.cogitave.brand.dtharness',
		})
		const bad = validatePackage(
			zipOf(buildBrandPackFiles(makeTestKey('dev-nope'))),
			trustedKeys(env),
			'x.nzx',
		)
		expect(bad.ok).toBe(false)
		const dir = mkdtempSync(join(tmpdir(), 'brand-folder-'))
		writeFileSync(
			join(dir, 'namzu-extension.json'),
			JSON.stringify({
				manifestVersion: 1,
				kind: 'brand',
				tenant: 'T',
				brand: { productName: 'P', logo: 'l.svg' },
			}),
		)
		expect(validateFolder(dir).issues[0]?.message).toMatch(/not in the folder/)
		writeFileSync(join(dir, 'l.svg'), SAMPLE_SVG)
		expect(validateFolder(dir).ok).toBe(true)
		writeFileSync(join(dir, 'l.svg'), '<svg onload="x()"/>')
		expect(validateFolder(dir).ok).toBe(false)
		writeFileSync(
			join(dir, 'namzu-extension.json'),
			JSON.stringify({ kind: 'brand', manifestVersion: 1, tenant: 'T', brand: {}, entry: {} }),
		)
		expect(validateFolder(dir).ok).toBe(false)
		removeTempDir(dir)
	})
})

describe('the active brand for the engine', () => {
	afterEach(() => vi.unstubAllEnvs())

	it('is Namzu with no pack, and the pack agent name with one', () => {
		vi.stubEnv('NAMZU_HOME', home)
		vi.stubEnv('NAMZU_BRAND_POLICY_DIR', '/nonexistent-brand-policy')
		forgetActiveBrand()
		expect(activeAgentName()).toBe('Namzu')
		expect(activeProductName()).toBe('Namzu')
		host().add(zipOf(buildBrandPackFiles(key)))
		vi.stubEnv('NAMZU_EXTENSION_DEV', '1')
		vi.stubEnv('NAMZU_EXTENSION_TEST_PUBLIC_KEY', env.NAMZU_EXTENSION_TEST_PUBLIC_KEY)
		forgetActiveBrand()
		expect(activeAgentName()).toBe('DT Harness')
		expect(activeProductName()).toBe('DT Harness')
		expect(readFileSync(join(home, 'brand', 'pack', 'namzu-extension.json'), 'utf8')).toContain(
			'DT Harness',
		)
	})

	it('is Namzu when the brand cannot be read', () => {
		vi.stubEnv('NAMZU_HOME', home)
		vi.stubEnv('NAMZU_BRAND', 'off')
		forgetActiveBrand()
		expect(activeAgentName()).toBe('Namzu')
	})
})
