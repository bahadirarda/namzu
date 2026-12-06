import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
	appDirOf,
	detectLayout,
	manifestDigest,
	parseCurrentFile,
	readyPathOf,
	validVersion,
} from './update-layout.js'

const read = (name: string): any =>
	JSON.parse(
		readFileSync(new URL(`../../../../conformance/namzu-updater/${name}`, import.meta.url), 'utf8'),
	)

describe('current.json (conformance/namzu-updater/launcher-current.json)', () => {
	const vectors = read('launcher-current.json')
	for (const item of vectors.valid)
		it(`reads ${item.name}`, () => {
			const file = parseCurrentFile(JSON.stringify(item.input))
			expect(file?.current).toBe(item.canonical.current)
			expect(file?.state).toBe(item.canonical.state)
			expect(file?.previous).toBe(item.canonical.previous)
			expect(file?.failed.map((f) => f.version) ?? []).toEqual(
				(item.canonical.failed ?? []).map((f: { version: string }) => f.version),
			)
		})
	for (const text of vectors.invalid as string[])
		it(`refuses ${JSON.stringify(text).slice(0, 50)}`, () => {
			expect(parseCurrentFile(text)).toBeUndefined()
		})
})

describe('names (conformance/namzu-updater/layout.json)', () => {
	for (const item of read('layout.json').names.filter((n: { root: string }) =>
		n.root.includes('\\'),
	))
		it(`names the folders under ${item.root}`, () => {
			expect(appDirOf(item.root, item.version)).toBe(item.appDir)
			expect(readyPathOf(item.root, item.version)).toBe(item.ready)
		})
})

describe('the manifest digest (conformance/namzu-updater/manifest.json)', () => {
	for (const item of read('manifest.json').parse.filter((p: { digest?: string }) => p.digest))
		it(`digests ${item.name}`, () => {
			expect(manifestDigest(item.manifest.files)).toBe(item.digest)
		})
})

describe('detecting the layout', () => {
	const root = 'C:\\Users\\Şule Öz\\AppData\\Local\\Programs\\Namzu'
	const present = new Set([`${root}\\current.json`, `${root}\\Namzu.exe`])
	const exists = (p: string): boolean => present.has(p)
	it('finds the root and the version from the program path', () => {
		expect(detectLayout(`${root}\\app-0.8.47\\Namzu-app.exe`, 'win32', { exists })).toEqual({
			root,
			version: '0.8.47',
		})
	})
	it('says no for the flat layout, another platform and a missing pointer', () => {
		expect(detectLayout(`${root}\\Namzu.exe`, 'win32', { exists })).toBeUndefined()
		expect(detectLayout(`${root}\\app-1.0.0\\Namzu-app.exe`, 'linux', { exists })).toBeUndefined()
		expect(
			detectLayout(`${root}\\app-1.0.0\\Namzu-app.exe`, 'win32', { exists: () => false }),
		).toBeUndefined()
		expect(detectLayout(`${root}\\app-..\\Namzu-app.exe`, 'win32', { exists })).toBeUndefined()
	})
	it('accepts only versions that cannot leave the folder', () => {
		expect(validVersion('1.0.0-beta.2+build_5')).toBe(true)
		for (const bad of ['', '..', 'a/b', 'a\\b', 'a b', '1..2'])
			expect(validVersion(bad)).toBe(false)
	})
})
