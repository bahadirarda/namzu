import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Session } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserTabsKey } from '../shared/state-registry.js'
import { fakePane, tabStore } from './__fixtures__/fake-pane.js'
import { LocalPages, worthSaying } from './browser-offline.js'
import type { BrowserPaneHost } from './browser-pane.js'

const owners: BrowserPaneHost[] = []
afterEach(() => {
	for (const host of owners.splice(0)) host.dispose()
})

function setup(tabState = tabStore()) {
	const pane = fakePane({ tabState })
	owners.push(pane.host)
	return pane
}

const PAGE = 'file:///work/page.html'
const WEB = 'https://elsewhere.test/collect'

describe('a local page Namzu opens', () => {
	it('sends nothing out until the person allows it, and says it was refused', () => {
		const { host, pageNamed, refused } = setup()
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		const page = pageNamed(PAGE)
		for (const address of [WEB, 'http://127.0.0.1:9/x', 'wss://elsewhere.test/socket'])
			expect(refused(page, address)).toBe(true)
		const [tab] = host.handle('a', { kind: 'state' }).tabs
		expect(tab?.webRefused).toBe(true)

		host.handle('a', { kind: 'allow-web', tabId: tab?.id ?? '' })
		const allowed = pageNamed(PAGE)
		expect(refused(allowed, WEB)).toBe(false)
		expect(host.handle('a', { kind: 'state' }).tabs[0]?.webRefused).toBeUndefined()
		// What the page without web access still sends as it goes is refused.
		expect(page.closed).toBe(true)
		expect(refused(page, WEB)).toBe(true)
		// Allowed once: Namzu opening it again does not take the web away.
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		expect(refused(pageNamed(PAGE), WEB)).toBe(false)
	})

	it('is still shut after a restart, while one the person opened loads as any page', () => {
		const stored = tabStore()
		setup(stored).host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		expect(JSON.parse(stored.entries.get(browserTabsKey('a')) ?? '{}').closed).toEqual([PAGE])

		const again = setup(stored)
		const [tab] = again.host.handle('a', { kind: 'state' }).tabs
		again.host.handle('a', { kind: 'select', tabId: tab?.id ?? '' })
		expect(again.refused(again.pageNamed(PAGE), WEB)).toBe(true)

		const own = setup()
		own.host.handle('a', { kind: 'open', path: '/work/page.html' })
		expect(own.refused(own.pageNamed(PAGE), WEB)).toBe(false)
	})

	it('leads only to other files, which are shut with it', () => {
		const { host, pageNamed, refused } = setup()
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		const page = pageNamed(PAGE)
		let stopped = false
		page.does(
			'will-navigate',
			{
				preventDefault: () => {
					stopped = true
				},
			},
			WEB,
		)
		expect(stopped).toBe(true)
		page.does('will-navigate', { preventDefault: () => {} }, 'file:///work/next.html')
		page.commit('file:///work/next.html')
		expect(refused(page, WEB)).toBe(true)
	})
})

describe('the space without web access', () => {
	it('holds the page Namzu opened, where nothing reaches a server, a tab or not', () => {
		const { host, pageNamed, refused, proxies, spaceOf } = setup()
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		const page = pageNamed(PAGE)
		expect(proxies.get(spaceOf(page))).toEqual({
			mode: 'fixed_servers',
			proxyRules: 'http://127.0.0.1:1',
			proxyBypassRules: '<-loopback>',
		})
		// A shared worker is no tab's, and what it asks for is refused all the same.
		const worker = { ...page, id: 999, view: page.view } as typeof page
		expect(refused(worker, WEB)).toBe(true)
		expect(refused(page, WEB, 'mainFrame')).toBe(true)

		const own = setup()
		own.host.handle('a', { kind: 'open', path: '/work/page.html' })
		expect(own.proxies.size).toBe(0)
		expect(own.spaceOf(own.pageNamed(PAGE))).not.toBe(spaceOf(page))
	})

	it('holds a peer connection to the proxy from before the page loads until it is allowed', () => {
		const { host, pageNamed } = setup()
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		const set = (page: ReturnType<typeof pageNamed>) =>
			vi.mocked(page.view.webContents.setWebRTCIPHandlingPolicy)
		const shut = pageNamed(PAGE)
		expect(set(shut).mock.calls[0]).toEqual(['disable_non_proxied_udp'])
		expect(set(shut).mock.invocationCallOrder[0]).toBeLessThan(
			shut.loadURL.mock.invocationCallOrder[0] ?? 0,
		)
		expect(new Set(set(shut).mock.calls.flat())).toEqual(new Set(['disable_non_proxied_udp']))

		const [tab] = host.handle('a', { kind: 'state' }).tabs
		host.handle('a', { kind: 'allow-web', tabId: tab?.id ?? '' })
		expect(set(pageNamed(PAGE)).mock.lastCall).toEqual(['default'])
	})

	it('is left when the person goes to the web, and come back to with Back', () => {
		const { host, pageNamed, refused, spaceOf } = setup()
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		const shut = pageNamed(PAGE)
		host.handle('a', { kind: 'go', address: WEB })
		const web = pageNamed(WEB)
		expect(spaceOf(web)).not.toBe(spaceOf(shut))
		expect(refused(web, WEB)).toBe(false)
		expect(refused(shut, WEB)).toBe(true)
		expect(host.handle('a', { kind: 'state' }).tabs[0]?.canGoBack).toBe(true)

		host.handle('a', { kind: 'back' })
		const again = pageNamed(PAGE)
		expect(spaceOf(again)).toBe(spaceOf(shut))
		expect(refused(again, WEB)).toBe(true)
		expect(host.handle('a', { kind: 'state' }).tabs[0]?.canGoForward).toBe(true)

		host.handle('a', { kind: 'forward' })
		expect(refused(pageNamed(WEB), WEB)).toBe(false)
	})

	it('is left when the person opens the file as their own', () => {
		const { host, pageNamed, refused } = setup()
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		host.handle('a', { kind: 'open', path: '/work/page.html' })
		expect(refused(pageNamed(PAGE), WEB)).toBe(false)
	})

	it('is where a tab goes that a page with web access sends to a shut file', async () => {
		const { host, pageNamed, refused, spaceOf } = setup()
		const own = 'file:///work/index.html'
		host.handle('a', { kind: 'open', path: '/work/page.html', byNamzu: true })
		const space = spaceOf(pageNamed(PAGE))
		host.handle('a', { kind: 'new', address: own })
		const index = pageNamed(own)
		// The request is refused where it was made, and the tab goes there in the other space.
		expect(refused(index, PAGE, 'mainFrame')).toBe(true)
		await new Promise((resolve) => setImmediate(resolve))
		expect(index.closed).toBe(true)
		const moved = pageNamed(PAGE)
		expect(spaceOf(moved)).toBe(space)
		expect(moved.entries.map((entry) => entry.url)).toEqual([own, PAGE])
		expect(refused(moved, WEB)).toBe(true)
	})

	it('loads nothing until its proxy is in place', async () => {
		let ready = () => {}
		const waiting = new Promise<void>((resolve) => {
			ready = resolve
		})
		const pane = fakePane({
			sessionOf: () =>
				({
					setPermissionRequestHandler: () => {},
					setPermissionCheckHandler: () => {},
					setDevicePermissionHandler: () => {},
					setProxy: () => waiting,
					on: () => {},
					webRequest: { onBeforeRequest: () => {}, onHeadersReceived: () => undefined },
				}) as unknown as Session,
		})
		owners.push(pane.host)
		pane.host.handle('slow', { kind: 'open', path: '/work/page.html', byNamzu: true })
		expect(pane.pages.at(-1)?.loadURL).not.toHaveBeenCalled()
		ready()
		await waiting
		await new Promise((resolve) => setImmediate(resolve))
		expect(pane.pages.at(-1)?.loadURL).toHaveBeenCalledWith(PAGE)
	})
})

describe('a local page without web access in a tab Namzu opened', () => {
	const opened = async () => {
		const pane = setup()
		pane.host.openAgentTab('a', undefined)
		const tab = pane.host.newAgentTab('a', PAGE)
		// The first address is loaded once whoever drives the tab has heard of it.
		await new Promise((resolve) => setImmediate(resolve))
		return { ...pane, tab, page: pane.pageNamed(PAGE) }
	}

	it('keeps its view, and is told to make no peer connection by its response', async () => {
		const { page, listed, proxies } = await opened()
		expect(proxies.size).toBe(0)
		expect(listed(page, PAGE)).toBe('("*://*:*/*")')
		// A document inside it too.
		expect(listed(page, 'file:///work/part.svg', 'subFrame')).toBe('("*://*:*/*")')
		// Nothing but documents of the machine.
		expect(listed(page, PAGE, 'image')).toBeUndefined()
		expect(listed(page, WEB)).toBeUndefined()
		expect(listed(page, 'file:///work/other.html')).toBeUndefined()
	})

	it('loads as any page once the person allows it', async () => {
		const { host, page, listed, tab } = await opened()
		host.handle('a', { kind: 'allow-web', tabId: tab?.id ?? '' })
		expect(listed(page, PAGE)).toBeUndefined()
	})

	it('is the person’s own page when they open it, which says nothing', () => {
		const { host, pageNamed, listed } = setup()
		host.handle('a', { kind: 'open', path: '/work/page.html' })
		expect(listed(pageNamed(PAGE), PAGE)).toBeUndefined()
	})
})

describe('a yes to web access', () => {
	const folders: string[] = []
	afterEach(() => {
		for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
	})
	const written = () => {
		const folder = realpathSync(mkdtempSync(join(tmpdir(), 'offline-')))
		folders.push(folder)
		const path = join(folder, 'page.html')
		writeFileSync(path, '<h1>first</h1>')
		return { folder, path, url: pathToFileURL(path).href }
	}
	const opened = (folder: string, path: string, url: string, tabState = tabStore()) => {
		const pane = fakePane({ tabState, workFolder: () => folder })
		owners.push(pane.host)
		const open = () => pane.host.handle('a', { kind: 'open', path, byNamzu: true })
		const [tab] = open().tabs
		pane.host.handle('a', { kind: 'allow-web', tabId: tab?.id ?? '' })
		return { ...pane, open, page: () => pane.pageNamed(url), tabState }
	}

	it('is to the file as it read then: a changed one asks again', () => {
		const file = written()
		const pane = opened(file.folder, file.path, file.url)
		pane.open()
		expect(pane.refused(pane.page(), WEB)).toBe(false)

		writeFileSync(file.path, '<h1>second</h1>')
		pane.open()
		expect(pane.refused(pane.page(), WEB)).toBe(true)
		expect(pane.host.handle('a', { kind: 'state' }).tabs[0]?.webRefused).toBe(true)
	})

	it('is not taken back by a reload of an unchanged file, and is by one of a changed file', () => {
		const file = written()
		const pane = opened(file.folder, file.path, file.url)
		pane.host.handle('a', { kind: 'reload' })
		expect(pane.refused(pane.page(), WEB)).toBe(false)

		writeFileSync(file.path, '<h1>second</h1>')
		pane.host.handle('a', { kind: 'reload' })
		expect(pane.refused(pane.page(), WEB)).toBe(true)
	})

	it('is not kept over a restart', () => {
		const file = written()
		const stored = tabStore()
		opened(file.folder, file.path, file.url, stored)
		const again = fakePane({ tabState: stored, workFolder: () => file.folder })
		owners.push(again.host)
		const [tab] = again.host.handle('a', { kind: 'state' }).tabs
		again.host.handle('a', { kind: 'select', tabId: tab?.id ?? '' })
		expect(again.refused(again.pageNamed(file.url), WEB)).toBe(true)
	})

	it('does not shut, after a restart, a file the person has since opened themselves', () => {
		const file = written()
		const stored = tabStore()
		const pane = opened(file.folder, file.path, file.url, stored)
		pane.host.handle('a', { kind: 'open', path: file.path })
		const again = fakePane({ tabState: stored, workFolder: () => file.folder })
		owners.push(again.host)
		const [tab] = again.host.handle('a', { kind: 'state' }).tabs
		again.host.handle('a', { kind: 'select', tabId: tab?.id ?? '' })
		expect(again.refused(again.pageNamed(file.url), WEB)).toBe(false)
	})
})

describe('the files that are shut', () => {
	it('are named without query or fragment', () => {
		const pages = new LocalPages()
		pages.opened(`${PAGE}?v=2#top`, true)
		expect(pages.offline(PAGE)).toBe(true)
		expect(pages.offline('https://elsewhere.test/page.html')).toBe(false)
	})

	it('are told of a refused script or icon font, not of a text font', () => {
		expect(worthSaying('https://cdn.test/app.js', 'script')).toBe(true)
		expect(worthSaying('https://fonts.gstatic.com/a.woff2', 'font')).toBe(false)
		expect(worthSaying('https://fonts.googleapis.com/css?family=Inter', 'stylesheet')).toBe(false)
		expect(
			worthSaying('https://fonts.googleapis.com/icon?family=Material+Icons', 'stylesheet'),
		).toBe(true)
	})
})
