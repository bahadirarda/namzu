import { describe, expect, it } from 'vitest'
import { liveInputRefused } from './agent.js'

const base = { modifiers: [] as [], expiresAt: 0, exclude: [] }
const text = { ...base, kind: 'text' as const, text: 'merhaba' }
const click = { ...base, kind: 'click' as const, x: 1, y: 1 }
const drag = {
	...base,
	kind: 'drag' as const,
	path: [
		{ x: 1, y: 1 },
		{ x: 40, y: 1 },
	],
	durations: [0],
}
const key = { ...base, kind: 'key' as const, key: 't', modifiers: ['command' as const] }
const rules = (browserWindows: 'look' | 'ask' | 'act', deniedApps: string[] = []) => ({
	deniedApps,
	browserWindows,
})

describe('which application a live voice input may reach', () => {
	it('types and presses keys in a browser under Full access unless the setting is Only look', () => {
		for (const input of [text, key]) {
			expect(liveInputRefused(input, 'Microsoft Edge', rules('ask'))).toBe(false)
			expect(liveInputRefused(input, 'Microsoft Edge', rules('act'))).toBe(false)
			expect(liveInputRefused(input, 'Microsoft Edge', rules('look'))).toBe(true)
		}
		// A key that only moves the page is fine to look at.
		expect(
			liveInputRefused({ ...key, key: 'page_down', modifiers: [] }, 'Safari', rules('look')),
		).toBe(false)
	})

	it('never types into a terminal, a remote desktop or a denied app; a code editor takes text', () => {
		// Text held to the window a click went to follows the same rules: the window never widens them.
		const bound = { ...text, window: { hwnd: 77, pid: 501, app: 'Terminal' } }
		for (const input of [text, bound]) {
			for (const app of ['Terminal', 'Microsoft Remote Desktop', 'Notes'])
				expect(liveInputRefused(input, app, rules('act', ['Notes']))).toBe(true)
			// The host holds the input back while the editor's own terminal has the keyboard.
			expect(liveInputRefused(input, 'Visual Studio Code', rules('act', ['Notes']))).toBe(false)
			expect(liveInputRefused(input, 'Notes', rules('act'))).toBe(false)
		}
	})

	it('clicks in any application but a denied one, a terminal included', () => {
		expect(liveInputRefused(click, 'Terminal', rules('look'))).toBe(false)
		expect(liveInputRefused(click, 'Microsoft Edge', rules('look'))).toBe(false)
		expect(liveInputRefused(click, 'Notes', rules('act', ['notes']))).toBe(true)
	})

	it('drags where it would click: in any application but a denied one', () => {
		for (const app of ['Terminal', 'Microsoft Edge'])
			expect(liveInputRefused(drag, app, rules('look'))).toBe(false)
		expect(liveInputRefused(drag, 'Notes', rules('act', ['notes']))).toBe(true)
	})
})
