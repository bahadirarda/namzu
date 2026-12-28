import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakePane } from './__fixtures__/fake-pane.js'
import type { BrowserPaneHost } from './browser-pane.js'

const owners: BrowserPaneHost[] = []
afterEach(() => {
	for (const host of owners.splice(0)) host.dispose()
})

/** The pane on screen at 400,100 in a window at 100,50, on a tab that went to two pages. */
function shown() {
	const record = vi.fn()
	const { host, pages } = fakePane({ history: { record, retitle: vi.fn() } })
	owners.push(host)
	host.handle('a', { kind: 'new', address: 'https://example.test/one' })
	host.handle('a', { kind: 'place', bounds: { x: 400, y: 100, width: 600, height: 500 } })
	host.handle('a', { kind: 'go', address: 'https://example.test/two' })
	const page = pages[0]
	if (!page) throw new Error('no page')
	record.mockClear()
	return { host, page, record }
}

const over = { x: 100 + 450, y: 50 + 300 }

describe('a two-finger swipe the window is told of', () => {
	it('goes back and ahead in the tab under the pointer', () => {
		const { host, page } = shown()
		host.swipe('left', over)
		expect(page.view.webContents.getURL()).toBe('https://example.test/one')
		host.swipe('right', over)
		expect(page.view.webContents.getURL()).toBe('https://example.test/two')
	})

	it('moves nothing when the pointer is beside the page, for an up or down swipe, or with no page on screen', () => {
		const { host, page } = shown()
		host.swipe('left', { x: 100 + 399, y: 50 + 300 })
		host.swipe('left', { x: 100 + 450, y: 50 + 601 })
		host.swipe('up', over)
		host.handle('a', { kind: 'place', bounds: null })
		host.swipe('left', over)
		expect(page.view.webContents.getURL()).toBe('https://example.test/two')
	})

	it('is the person’s own doing while Namzu is on the tab', () => {
		const { host, page, record } = shown()
		const tabId = host.handle('a', { kind: 'state' }).active ?? ''
		host.beginAct('a', tabId)
		page.view.webContents.loadURL('https://example.test/sent')
		expect(record).not.toHaveBeenCalled()
		host.swipe('left', over)
		expect(record).toHaveBeenCalledExactlyOnceWith('https://example.test/two', '')
	})
})
