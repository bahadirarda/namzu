import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type FakePage, fakePane } from './__fixtures__/fake-pane.js'
import type { BrowserPaneHost } from './browser-pane.js'
import { CHOSEN_TAB_KEPT_MS, MAX_HIDDEN_LIVE_PAGES, pagesToSleep } from './browser-tab-budget.js'

const owners: BrowserPaneHost[] = []
beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	for (const host of owners.splice(0)) host.dispose()
	vi.useRealTimers()
})

describe('which pages sleep', () => {
	it('takes the longest unseen of those that may, as many as are over the budget', () => {
		const pages = [3, 1, 2].map((seenAt) => ({ seenAt, free: seenAt !== 1 }))
		expect(pagesToSleep(pages, 3)).toEqual({ over: 0, candidates: [] })
		expect(pagesToSleep(pages, 1)).toEqual({
			over: 2,
			candidates: [
				{ seenAt: 2, free: true },
				{ seenAt: 3, free: true },
			],
		})
	})
})

/** Five conversations of eight tabs each, made one after another: 40 pages, none on screen. */
async function fortyPages(prepare?: (pages: FakePage[], host: BrowserPaneHost) => void) {
	const pane = fakePane()
	owners.push(pane.host)
	for (let conversation = 0; conversation < 5; conversation++)
		for (let tab = 0; tab < 8; tab++) {
			vi.advanceTimersByTime(1000)
			pane.host.handle(`c${conversation}`, {
				kind: 'new',
				address: `https://example.test/${conversation}/${tab}`,
			})
		}
	const made = [...pane.pages]
	prepare?.(made, pane.host)
	// A pass may already be waiting for a page to answer; this asks once more and lets all of it run.
	await pane.host.restPages()
	await vi.advanceTimersByTimeAsync(0)
	const asleep = () => made.flatMap((page, n) => (page.closed ? [n] : []))
	return { ...pane, made, asleep }
}

describe('pages off the screen past the budget', () => {
	it('puts the longest unseen to sleep, and leaves the budget alive', async () => {
		const { asleep, host } = await fortyPages()
		// The eighth page of each conversation is its chosen tab, seen within the half hour.
		expect(asleep()).toEqual([0, 1, 2, 3, 4, 5, 6, 8])
		expect(asleep()).toHaveLength(40 - MAX_HIDDEN_LIVE_PAGES)
		// Not offered as a tab to load: showing it loads it.
		expect(host.handle('c0', { kind: 'state' }).tabs[0]?.dormant).toBeUndefined()
	})

	it('leaves alone a page that plays, holds something typed, or Namzu is on', async () => {
		const { asleep } = await fortyPages((pages, host) => {
			pages[0]?.does('audio-state-changed', { audible: true })
			if (pages[1]) pages[1].holdsInput = true
			const tabs = host.handle('c0', { kind: 'state' }).tabs
			host.beginAct('c0', tabs[2]?.id ?? '')
		})
		expect(asleep()).toEqual([3, 4, 5, 6, 8, 9, 10, 11])
	})

	it('takes a chosen tab too once it has not been on screen for half an hour', async () => {
		const { asleep, host } = await fortyPages(() => {
			vi.advanceTimersByTime(CHOSEN_TAB_KEPT_MS)
		})
		expect(asleep()).toContain(7)
		expect(host.handle('c0', { kind: 'state' }).tabs).toHaveLength(8)
	})

	it('wakes with its list where it was when the tab is shown', async () => {
		const { host, pages, made } = await fortyPages()
		const [first] = host.handle('c0', { kind: 'state' }).tabs
		host.handle('c0', { kind: 'select', tabId: first?.id ?? '' })
		const woken = pages.find(
			(page) => page !== made[0] && page.view.webContents.getURL() === 'https://example.test/0/0',
		)
		expect(woken?.restore).toHaveBeenCalledOnce()
	})
})
