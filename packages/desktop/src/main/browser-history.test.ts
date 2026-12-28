import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakePane } from './__fixtures__/fake-pane.js'
import { historyAddress } from './browser-address.js'
import { BrowsingHistory } from './browser-history.js'
import type { BrowserPaneHost } from './browser-pane.js'

const folders: string[] = []
const owners: BrowserPaneHost[] = []
afterEach(() => {
	for (const host of owners.splice(0)) host.dispose()
	for (const folder of folders.splice(0)) {
		chmodSync(folder, 0o700)
		rmSync(folder, { recursive: true, force: true })
	}
})

const day = 24 * 60 * 60 * 1000

function kept() {
	const folder = mkdtempSync(join(tmpdir(), 'history-'))
	folders.push(folder)
	const file = join(folder, 'history.json')
	let now = 10 * day
	const onError = vi.fn()
	const open = () => new BrowsingHistory({ file, now: () => now, onError })
	return {
		folder,
		file,
		onError,
		open,
		history: open(),
		later: (ms = 1000) => {
			now += ms
		},
	}
}

const addresses = (history: BrowsingHistory, query: string) =>
	history.handle({ kind: 'suggest', query }).suggestions?.map((row) => row.url)

describe('an address as the history keeps it', () => {
	it('drops the user name, the fragment and a query that signs someone in', () => {
		expect(historyAddress('https://ada:pw@example.test/a?page=2#x')).toBe(
			'https://example.test/a?page=2',
		)
		expect(historyAddress('https://example.test/a?access_token=abc')).toBe('https://example.test/a')
		expect(historyAddress('file:///work/page.html')).toBeUndefined()
	})

	it('does not keep a link whose path signs someone in', () => {
		const hex = '3f9a1c7e5b2d8046a9e1f3c5b7d9024681ace0bd'
		const random = 'q7Rk2mZp9Xv4Lt8Nc3Hw6Yb1Jd5Fs0Ga'
		for (const path of [
			`reset-password/${hex}`,
			`magic/${random}`,
			'auth/verify/550e8400-e29b-41d4-a716-446655440000',
		])
			expect(historyAddress(`https://app.test/${path}`)).toBeUndefined()
		// A commit, a shared document and a long title are named by such runs too, and are kept.
		for (const path of [
			`namzu/repo/commit/${hex}`,
			`document/d/${random}/edit`,
			'blog/how-to-write-a-good-changelog-in-2026',
			'reset-password/how-to-reset-a-password-in-2026',
		])
			expect(historyAddress(`https://app.test/${path}`)).toBe(`https://app.test/${path}`)
	})
})

describe('the browsing history', () => {
	it('offers nothing before a word, then what starts with it, then what was opened most', () => {
		const { history, later } = kept()
		history.record('https://other.test/shop-window', 'A shop')
		later()
		history.record('https://other.test/shop-window', 'A shop')
		later()
		history.record('https://news.test/about-the-shop', 'News')
		later()
		history.record('https://www.shop.test/', 'Home')
		expect(addresses(history, ' ')).toEqual([])
		expect(addresses(history, 'shop')).toEqual([
			'https://www.shop.test/',
			'https://other.test/shop-window',
			'https://news.test/about-the-shop',
		])
	})

	it('forgets every day of a removed address, and it stays gone after a restart', () => {
		const { history, open, later } = kept()
		history.record('https://example.test/a', 'A')
		later(2 * day)
		history.record('https://example.test/a', 'A')
		history.record('https://example.test/b', 'B')
		history.handle({ kind: 'forget', url: 'https://example.test/a' })
		expect(addresses(open(), 'example')).toEqual(['https://example.test/b'])
	})

	it('removes the chosen lines only', () => {
		const { history, later } = kept()
		history.record('https://example.test/a', 'A')
		later(2 * day)
		history.record('https://example.test/a', 'A')
		const listed = history.handle({ kind: 'list', query: '', offset: 0 }).visits ?? []
		expect(listed).toHaveLength(2)
		history.handle({ kind: 'remove', ids: [listed[0]?.id ?? ''] })
		expect(history.handle({ kind: 'list', query: '', offset: 0 }).total).toBe(1)
	})

	it('keeps the lines and says so when a removal cannot be written', () => {
		const { history, folder, onError } = kept()
		history.record('https://example.test/a', 'A')
		history.flush()
		chmodSync(folder, 0o500)
		expect(() => history.handle({ kind: 'forget', url: 'https://example.test/a' })).toThrow()
		expect(onError).toHaveBeenCalledWith(expect.anything(), 'write')
		expect(addresses(history, 'example')).toEqual(['https://example.test/a'])
	})

	it('never writes over a file it could not read, and does not call it empty', () => {
		const { history, file, onError } = kept()
		// A folder where the file should be: it cannot be read as one.
		mkdirSync(file)
		expect(() => history.handle({ kind: 'list', query: '', offset: 0 })).toThrow()
		history.record('https://example.test/a', 'A')
		history.flush()
		expect(onError).toHaveBeenCalledWith(expect.anything(), 'read')
		expect(history.sites()).toBeUndefined()
		rmSync(file, { recursive: true })
		writeFileSync(file, JSON.stringify({ version: 1, rows: [] }))
		history.record('https://example.test/b', 'B')
		history.flush()
		expect(readFileSync(file, 'utf8')).toContain('/b')
	})
})

describe('whose visit it was', () => {
	function tab() {
		const record = vi.fn()
		const pane = fakePane({ history: { record, retitle: vi.fn() } })
		owners.push(pane.host)
		pane.host.handle('a', { kind: 'new', address: 'https://example.test/own' })
		const page = pane.pages[0]
		if (!page) throw new Error('no page')
		const tabId = pane.host.handle('a', { kind: 'state' }).active ?? ''
		const visits = () => record.mock.calls.map(([url]) => url)
		return { ...pane, page, tabId, visits, record }
	}

	it('leaves out where Namzu sends the tab and where that page goes by itself', () => {
		const { host, page, tabId, visits, record } = tab()
		expect(visits()).toEqual(['https://example.test/own'])
		record.mockClear()
		host.beginAct('a', tabId)
		page.view.webContents.loadURL('https://example.test/sent')
		host.endAct('a', tabId)
		page.commit('https://example.test/redirected')
		expect(visits()).toEqual([])
		// A press of the person's on it takes it over.
		page.does('input-event', {}, { type: 'mouseDown' })
		page.commit('https://example.test/clicked')
		expect(visits()).toEqual(['https://example.test/clicked'])
	})

	it('counts what is typed into the bar, on a tab Namzu had sent too', () => {
		const { host, page, tabId, visits, record } = tab()
		host.beginAct('a', tabId)
		page.view.webContents.loadURL('https://example.test/sent')
		host.endAct('a', tabId)
		record.mockClear()
		host.handle('a', { kind: 'go', address: 'https://example.test/typed' })
		expect(visits()).toEqual(['https://example.test/typed'])
	})
})
