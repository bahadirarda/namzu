import { describe, expect, it } from 'vitest'
import { readBrowserRequest } from './browser-pane.js'

describe('readBrowserRequest', () => {
	it('reads each kind', () => {
		expect(readBrowserRequest({ kind: 'go', address: 'https://a.b' })).toEqual({
			kind: 'go',
			address: 'https://a.b',
		})
		expect(readBrowserRequest({ kind: 'back' })).toEqual({ kind: 'back' })
		expect(readBrowserRequest({ kind: 'freeze', extra: 1 })).toEqual({ kind: 'freeze' })
		expect(readBrowserRequest({ kind: 'place', bounds: null })).toEqual({
			kind: 'place',
			bounds: null,
		})
		expect(
			readBrowserRequest({ kind: 'place', bounds: { x: 1, y: 2, width: 3, height: 4, extra: 9 } }),
		).toEqual({ kind: 'place', bounds: { x: 1, y: 2, width: 3, height: 4 } })
	})
	it('refuses what is not a request', () => {
		for (const bad of [
			null,
			'go',
			{ kind: 'eval' },
			{ kind: 'go', address: 5 },
			{ kind: 'go', address: 'x'.repeat(5000) },
			{ kind: 'place', bounds: { x: 1, y: 2, width: Number.NaN, height: 4 } },
			{ kind: 'place', bounds: { x: 1 } },
			{ kind: 'close' },
		])
			expect(() => readBrowserRequest(bad)).toThrow()
	})
})

it('reads the person’s take-over and hand-back of an agent tab', () => {
	expect(readBrowserRequest({ kind: 'takeover', tabId: 'a' })).toEqual({
		kind: 'takeover',
		tabId: 'a',
	})
	expect(readBrowserRequest({ kind: 'handback', tabId: 'a' })).toEqual({
		kind: 'handback',
		tabId: 'a',
	})
	expect(() => readBrowserRequest({ kind: 'takeover' })).toThrow()
})

describe('the requests of the tab keys, the menus and the files', () => {
	it('reads them', () => {
		for (const request of [
			{ kind: 'stop' },
			{ kind: 'reload', hard: true },
			{ kind: 'key', chord: { do: 'close' } },
			{ kind: 'key', chord: { do: 'select', number: 9 } },
			{ kind: 'move', tabId: 't', to: 1 },
			{ kind: 'close-others', tabId: 't' },
			{ kind: 'mute', tabId: 't', muted: true },
			{ kind: 'open-outside', tabId: 't' },
			{ kind: 'copy-link' },
			{ kind: 'screenshot' },
			{ kind: 'print' },
			{ kind: 'download', id: 'd', action: 'stop' },
		])
			expect(readBrowserRequest(request)).toEqual(request)
	})

	it('refuses a key or an action that is not one of them', () => {
		for (const request of [
			{ kind: 'key', chord: { do: 'quit' } },
			{ kind: 'key', chord: { do: 'select', number: 10 } },
			{ kind: 'key' },
			{ kind: 'move', tabId: 't', to: 1.5 },
			{ kind: 'download', id: 'd', action: 'open' },
		])
			expect(() => readBrowserRequest(request)).toThrow('Invalid browser request.')
	})
})

it('reads the person’s pointing at a page, and nothing that came with it', () => {
	expect(readBrowserRequest({ kind: 'pick', on: true, tabId: 'x' })).toEqual({
		kind: 'pick',
		on: true,
	})
	// Only a plain yes starts it.
	for (const on of [false, 'true', 1, undefined])
		expect(readBrowserRequest({ kind: 'pick', on })).toEqual({ kind: 'pick', on: false })
	expect(readBrowserRequest({ kind: 'page-picture', bytes: [1] })).toEqual({ kind: 'page-picture' })
})
