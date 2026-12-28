import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserDataSummary, clearBrowserData } from './browser-data.js'
import { BrowsingHistory } from './browser-history.js'

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function visited(...addresses: string[]) {
	const root = mkdtempSync(join(tmpdir(), 'namzu-browser-data-'))
	roots.push(root)
	const file = join(root, 'browser-history.json')
	const open = () => new BrowsingHistory({ file })
	const history = open()
	for (const address of addresses) history.record(address, '')
	history.flush()
	return { history, open, root }
}

const session = () =>
	({
		cookies: { get: async () => [{ domain: '.example.com' }] },
		getCacheSize: async () => 7,
		clearStorageData: vi.fn(async () => {}),
		clearAuthCache: vi.fn(async () => {}),
		clearCache: vi.fn(async () => {}),
	}) as unknown as Session

describe('deleting browsing data', () => {
	it('says how many sites the history holds and the last one visited', async () => {
		const { history } = visited(
			'https://one.example/a',
			'https://www.two.example/',
			'https://two.example/b',
		)
		expect(await browserDataSummary({ free: [session()], held: 0 }, history)).toEqual({
			history: { sites: 2, last: 'two.example' },
			sites: 1,
			cacheBytes: 7,
			inUse: false,
		})
		expect(visited().history.sites()).toEqual({ sites: 0 })
	})

	it('deletes the history for good when it is chosen, and only then', async () => {
		const { history, open } = visited('https://one.example/')
		const free = [session()]
		const all = () => true
		await clearBrowserData(
			{ free, held: 0 },
			{ history: false, siteData: false, cache: true },
			all,
			history,
		)
		expect(open().sites()).toEqual({ sites: 1, last: 'one.example' })
		await clearBrowserData(
			{ free, held: 0 },
			{ history: true, siteData: false, cache: false },
			all,
			history,
		)
		expect(history.sites()).toEqual({ sites: 0 })
		expect(open().sites()).toEqual({ sites: 0 })
	})

	it('fails when the history cannot be written', async () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-browser-data-'))
		roots.push(root)
		// A file stands where its folder would be made.
		writeFileSync(join(root, 'taken'), '')
		const history = new BrowsingHistory({ file: join(root, 'taken', 'browser-history.json') })
		history.record('https://one.example/', '')
		await expect(
			clearBrowserData(
				{ free: [], held: 0 },
				{ history: true, siteData: false, cache: false },
				() => true,
				history,
			),
		).rejects.toThrow()
	})
})
