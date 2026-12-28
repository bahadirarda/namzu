import { afterEach, describe, expect, it } from 'vitest'
import { browserTabsKey } from '../shared/state-registry.js'
import { fakePane, tabStore } from './__fixtures__/fake-pane.js'
import type { BrowserPaneHost } from './browser-pane.js'
import { historyItems, readHistory, savedHistory } from './browser-tab-history.js'

const owners: BrowserPaneHost[] = []
afterEach(() => {
	for (const host of owners.splice(0)) host.dispose()
})

function setup(tabState = tabStore()) {
	const pane = fakePane({ tabState })
	owners.push(pane.host)
	return pane
}

const rules = { workFolder: '/work', caseless: false }
const at = (name: string) => `https://example.test/${name}`
const entries = (...names: string[]) => names.map((name) => ({ url: at(name), title: name }))

/** A tab that went to three pages, then the window closed. */
function visitedThree() {
	const stored = tabStore()
	const first = setup(stored)
	first.host.handle('a', { kind: 'new', address: at('one') })
	for (const name of ['two', 'three']) first.host.handle('a', { kind: 'go', address: at(name) })
	first.host.dispose()
	const again = setup(stored)
	const tabId = again.host.handle('a', { kind: 'state' }).active ?? ''
	return { ...again, stored, tabId }
}

describe('the Back and Forward list that is written down', () => {
	it('is cleaned, without the neighbours cleaning made the same', () => {
		expect(
			savedHistory(
				[
					{ url: `${at('one')}?token=abc`, title: 'One' },
					{ url: `${at('one')}#part`, title: 'One again' },
					{ url: 'data:text/html,x', title: 'Data' },
					{ url: at('two'), title: 'Two' },
				],
				3,
				rules,
			),
		).toEqual({
			entries: [
				{ url: at('one'), title: 'One' },
				{ url: at('two'), title: 'Two' },
			],
			index: 1,
		})
	})

	it('keeps fifty each side of the shown page, and nothing when only that page is left', () => {
		const long = entries(...Array.from({ length: 140 }, (_, n) => `p${n}`))
		const kept = savedHistory(long, 70, rules)
		expect(kept?.entries).toHaveLength(101)
		expect(kept?.entries[kept.index]?.url).toBe(at('p70'))
		expect(savedHistory(entries('one'), 0, rules)).toBeUndefined()
		expect(readHistory(entries('one', 'two'), 7, rules)).toBeUndefined()
		expect(readHistory('nonsense', 0, rules)).toBeUndefined()
	})

	it('lists the nearest page first', () => {
		const list = entries('one', 'two', 'three')
		expect(historyItems(list, 2, 'back').map((item) => [item.index, item.title])).toEqual([
			[1, 'two'],
			[0, 'one'],
		])
		expect(historyItems(list, 0, 'forward').map((item) => item.index)).toEqual([1, 2])
	})
})

describe('a tab’s list after a restart', () => {
	it('is listed before the page loads, and a jump two back loads that entry', () => {
		const { host, tabId, pages } = visitedThree()
		const listed = host.handle('a', { kind: 'entries', tabId, direction: 'back' })
		expect(listed.entries?.map((item) => item.address)).toEqual([at('two'), at('one')])
		expect(pages[0]?.loadURL).not.toHaveBeenCalled()

		const state = host.handle('a', { kind: 'jump', tabId, index: 0 })
		expect(pages[0]?.view.webContents.getURL()).toBe(at('one'))
		expect(state.tabs[0]).toMatchObject({ canGoBack: false, canGoForward: true })
	})

	it('keeps the list when the page is typed into before it was ever loaded', () => {
		const { host, pages } = visitedThree()
		host.handle('a', { kind: 'go', address: at('four') })
		expect(pages[0]?.entries.map((entry) => entry.url)).toEqual(
			['one', 'two', 'three', 'four'].map(at),
		)
	})

	it('keeps the list after a page that would not load, and goes back through it', async () => {
		const { host, tabId, pages, stored } = visitedThree()
		const page = pages[0]
		if (!page) throw new Error('no page')
		// The engine takes the list and then fails to load its shown page.
		page.restore.mockImplementationOnce(
			(saved: { entries: { url: string; title: string }[]; index: number }) => {
				page.entries = saved.entries
				page.index = saved.index
				return Promise.reject(new Error('unreachable'))
			},
		)
		host.handle('a', { kind: 'select', tabId })
		await Promise.resolve()
		await Promise.resolve()
		expect(host.handle('a', { kind: 'state' }).tabs[0]).toMatchObject({
			dormant: true,
			canGoBack: true,
		})
		expect(
			JSON.parse(stored.entries.get(browserTabsKey('a')) ?? '{}').tabs[0].history,
		).toHaveLength(3)
	})
})
