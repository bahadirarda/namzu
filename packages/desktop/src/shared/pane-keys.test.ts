import { describe, expect, it } from 'vitest'
import { isTerminalAppChord } from '../renderer/terminal-keys.js'
import { browserChord, paneChord, paneFocusChord } from './pane-keys.js'

const key = (over: Partial<Parameters<typeof paneChord>[0]>) => ({
	key: '',
	code: '',
	ctrlKey: false,
	metaKey: false,
	shiftKey: false,
	altKey: false,
	...over,
})

describe('the pane chords', () => {
	it('maps the three keys and leaves Changes and Session without one', () => {
		expect(paneChord(key({ ctrlKey: true, key: "'", code: 'Quote' }), false)).toBe('terminal')
		expect(paneChord(key({ ctrlKey: true, shiftKey: true, key: 'B', code: 'KeyB' }), false)).toBe(
			'browser',
		)
		expect(paneChord(key({ ctrlKey: true, shiftKey: true, key: 'F', code: 'KeyF' }), false)).toBe(
			'files',
		)
		expect(paneChord(key({ metaKey: true, key: "'", code: 'Quote' }), true)).toBe('terminal')
	})

	it('does not take the keys the window already has', () => {
		// Ctrl+B is the sidebar, Ctrl+F is find in a terminal, Ctrl+Shift+A archives.
		expect(paneChord(key({ ctrlKey: true, key: 'b', code: 'KeyB' }), false)).toBeUndefined()
		expect(paneChord(key({ ctrlKey: true, key: 'f', code: 'KeyF' }), false)).toBeUndefined()
		expect(
			paneChord(key({ ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' }), false),
		).toBeUndefined()
		expect(
			paneChord(key({ ctrlKey: true, altKey: true, key: "'", code: 'Quote' }), false),
		).toBeUndefined()
		expect(paneChord(key({ metaKey: true, key: "'", code: 'Quote' }), false)).toBeUndefined()
	})

	it('travels on from inside a terminal instead of reaching the program', () => {
		const quote = key({ ctrlKey: true, key: "'", code: 'Quote' })
		expect(isTerminalAppChord(quote, false)).toBe(true)
		expect(
			isTerminalAppChord(key({ ctrlKey: true, shiftKey: true, key: 'F', code: 'KeyF' }), false),
		).toBe(true)
		expect(isTerminalAppChord(key({ ctrlKey: true, key: 'c', code: 'KeyC' }), false)).toBe(false)
	})
})

describe('pane focus chords', () => {
	it.each([false, true])(
		'maps all three chords and passes them through the terminal (mac=%s)',
		(mac) => {
			for (const [code, action] of [
				['KeyJ', 'next-pane'],
				['KeyH', 'previous-pane'],
				['KeyM', 'focus-conversation'],
			]) {
				const chord = key({ code, ctrlKey: !mac, metaKey: mac, shiftKey: true })
				expect(paneFocusChord(chord, mac)).toBe(action)
				expect(isTerminalAppChord(chord, mac)).toBe(true)
				expect(paneFocusChord(chord, !mac)).toBeUndefined()
			}
		},
	)

	it('leaves AltGr text and ordinary typing alone', () => {
		const chord = key({ code: 'KeyJ', ctrlKey: true, shiftKey: true })
		expect(paneFocusChord({ ...chord, altKey: true }, false)).toBeUndefined()
		expect(
			paneFocusChord({ ...chord, getModifierState: (name) => name === 'AltGraph' }, false),
		).toBeUndefined()
		expect(paneFocusChord(key({ code: 'KeyJ' }), false)).toBeUndefined()
	})
})

describe('the keys of the Browser pane', () => {
	const on = (over: Partial<Parameters<typeof browserChord>[0]>, mac = true) =>
		browserChord(key(over), mac)

	it('reads the address, tab and reload keys', () => {
		expect(on({ metaKey: true, key: 'l', code: 'KeyL' })).toEqual({ do: 'address' })
		expect(on({ metaKey: true, key: 't', code: 'KeyT' })).toEqual({ do: 'new-tab' })
		expect(on({ metaKey: true, key: 'w', code: 'KeyW' })).toEqual({ do: 'close' })
		expect(on({ metaKey: true, shiftKey: true, key: 't', code: 'KeyT' })).toEqual({
			do: 'reopen',
		})
		expect(on({ metaKey: true, key: 'r', code: 'KeyR' })).toEqual({ do: 'reload' })
		expect(on({ metaKey: true, shiftKey: true, key: 'r', code: 'KeyR' })).toEqual({
			do: 'hard-reload',
		})
		expect(on({ key: 'F5', code: 'F5' }, false)).toEqual({ do: 'reload' })
		expect(on({ ctrlKey: true, key: 'r', code: 'KeyR' }, false)).toEqual({ do: 'reload' })
		// The strip is reordered by dragging; the window's move-tab keys stay the window's.
		expect(
			on({ ctrlKey: true, shiftKey: true, key: 'PageUp', code: 'PageUp' }, false),
		).toBeUndefined()
		expect(on({ ctrlKey: true, key: 'Tab', code: 'Tab' })).toEqual({ do: 'next' })
		expect(on({ ctrlKey: true, shiftKey: true, key: 'Tab', code: 'Tab' })).toEqual({
			do: 'previous',
		})
		expect(on({ metaKey: true, key: '3', code: 'Digit3' })).toEqual({ do: 'select', number: 3 })
	})

	it('leaves typing alone and follows the keys the person chose', () => {
		expect(on({ key: 'l', code: 'KeyL' })).toBeUndefined()
		expect(on({ metaKey: true, key: 'k', code: 'KeyK' })).toBeUndefined()
		const chosen = { 'browser-address': 'Super+G' }
		expect(browserChord(key({ metaKey: true, key: 'g', code: 'KeyG' }), true, chosen)).toEqual({
			do: 'address',
		})
		expect(
			browserChord(key({ metaKey: true, key: 'l', code: 'KeyL' }), true, chosen),
		).toBeUndefined()
	})
})
