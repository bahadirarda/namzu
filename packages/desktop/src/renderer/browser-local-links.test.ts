import { describe, expect, it } from 'vitest'
import { storedDesktopSettings } from '../shared/settings-protocol.js'
import { isLocalAddress, linkOpensInBrowser } from './browser-link-routing.js'

describe('a link to a server on this computer', () => {
	it.each([
		'http://localhost:3000/',
		'http://app.localhost/',
		'http://LOCALHOST./',
		'http://127.0.0.1/x',
		'http://127.1.2.3/',
		'http://[::1]:8080/',
		'http://0.0.0.0:5173/',
		'http://[::ffff:127.0.0.1]/',
	])('is told apart: %s', (address) => {
		expect(isLocalAddress(address)).toBe(true)
		expect(linkOpensInBrowser(address, false, true)).toBe(true)
		expect(linkOpensInBrowser(address, true, false)).toBe(false)
	})

	it.each(['https://example.com/', 'http://192.168.1.4/', 'http://localhost.example.com/', 'x'])(
		'is not every address that looks near: %s',
		(address) => {
			expect(isLocalAddress(address)).toBe(false)
			expect(linkOpensInBrowser(address, true, false)).toBe(true)
		},
	)
})

describe('a settings file saved while one switch covered every link', () => {
	it('keeps local addresses outside for a person who had turned it off', () => {
		expect(storedDesktopSettings({ openLinksInBrowser: false }).openLocalLinksInBrowser).toBe(false)
		expect(
			storedDesktopSettings({ openLinksInBrowser: false, openLocalLinksInBrowser: true })
				.openLocalLinksInBrowser,
		).toBe(true)
		expect(storedDesktopSettings({ openLinksInBrowser: true }).openLocalLinksInBrowser).toBe(true)
	})
})
