import { describe, expect, it } from 'vitest'
import { keyEventOf, liveKeyOf, parseKeyCombo } from '../adapters/darwin.js'

it.each([
	['ctrl+a', 0, 'control'],
	['ctrl+e', 14, 'control'],
	['ctrl+u', 32, 'control'],
	['cmd+left', 123, 'command'],
	['cmd+right', 124, 'command'],
	['cmd+f', 3, 'command'],
	['shift+f13', 105, 'shift'],
	['cmd+help', 114, 'command'],
] as const)('maps %s to a single modified window key', (keys, code, flag) => {
	expect(keyEventOf(keys)).toEqual({ code, flags: [flag] })
})

describe('liveKeyOf', () => {
	it.each([
		['f13', 105],
		['f14', 107],
		['f15', 113],
		['f16', 106],
		['f17', 64],
		['f18', 79],
		['f19', 80],
		['f20', 90],
		['help', 114],
		['F12', 111],
		['Return', 36],
		['space', 49],
	])('gives the named key %s its fixed code', (name, code) => {
		expect(liveKeyOf(name)).toEqual({ code })
	})

	it.each([
		['shift', 56],
		['command', 55],
		['option', 58],
		['control', 59],
		['fn', 63],
	])('gives the modifier %s on its own its key code', (name, code) => {
		expect(liveKeyOf(name)).toEqual({ code, modifier: name })
	})

	it('leaves one character, in its composed form and its case, to the keyboard layout', () => {
		for (const character of ['t', 'T', '?', '+', '1', 'ı', 'ç', '\u{1F44D}\u{1F3FD}'])
			expect(liveKeyOf(character)).toEqual({ character })
		expect(liveKeyOf('e\u0301')).toEqual({ character: '\u00e9' })
	})

	it('reads a combination by its last key, as before', () => {
		expect(liveKeyOf('cmd+t')).toEqual({ character: 't' })
		expect(liveKeyOf('ctrl+shift+page_up')).toEqual({ code: 116 })
	})

	it.each([
		['warp'],
		['ab'],
		[''],
		['\n'],
		['\t'],
		['\u2028'],
		['cmd+'],
		['cmd+warp'],
		['hyper+t'],
		['constructor'],
		['__proto__'],
		['cmd+constructor'],
	])('has no key for %j', (name) => {
		expect(liveKeyOf(name)).toBeUndefined()
	})
})

describe('parseKeyCombo', () => {
	it('parses a bare key', () => {
		expect(parseKeyCombo('Return')).toEqual({ modifiers: [], mainKey: 'Return' })
		expect(parseKeyCombo('a')).toEqual({ modifiers: [], mainKey: 'a' })
	})

	it('parses single modifier combos', () => {
		expect(parseKeyCombo('cmd+c')).toEqual({ modifiers: ['command'], mainKey: 'c' })
		expect(parseKeyCombo('ctrl+v')).toEqual({ modifiers: ['control'], mainKey: 'v' })
		expect(parseKeyCombo('alt+Tab')).toEqual({ modifiers: ['option'], mainKey: 'Tab' })
		expect(parseKeyCombo('shift+Home')).toEqual({ modifiers: ['shift'], mainKey: 'Home' })
	})

	it('parses multi-modifier combos in order', () => {
		expect(parseKeyCombo('ctrl+shift+t')).toEqual({
			modifiers: ['control', 'shift'],
			mainKey: 't',
		})
		expect(parseKeyCombo('cmd+alt+shift+4')).toEqual({
			modifiers: ['command', 'option', 'shift'],
			mainKey: '4',
		})
	})

	it('normalises modifier aliases (meta/super/win → command, opt → option)', () => {
		expect(parseKeyCombo('meta+c').modifiers).toEqual(['command'])
		expect(parseKeyCombo('super+c').modifiers).toEqual(['command'])
		expect(parseKeyCombo('win+c').modifiers).toEqual(['command'])
		expect(parseKeyCombo('opt+c').modifiers).toEqual(['option'])
		expect(parseKeyCombo('Control+c').modifiers).toEqual(['control'])
	})

	it('throws on unknown modifier', () => {
		expect(() => parseKeyCombo('hyper+c')).toThrow(/unknown modifier/)
	})

	it('throws on empty input', () => {
		expect(() => parseKeyCombo('')).toThrow(/empty/)
		expect(() => parseKeyCombo('+++')).toThrow(/empty/)
	})
})
