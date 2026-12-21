import { describe, expect, it } from 'vitest'
import { NativeKeyboard, parseNativeCommand } from './screen-native-commands.js'

describe("the live service's native commands", () => {
	it.each([
		[
			{ type: 'computer.press', key: 'enter' },
			{ type: 'press', key: 'return', label: 'enter', modifiers: [] },
		],
		[
			{ type: 'computer.press', key: 'Delete' },
			{ type: 'press', key: 'forward_delete', label: 'delete', modifiers: [] },
		],
		[
			{ type: 'computer.press', key: 'pagedown' },
			{ type: 'press', key: 'page_down', label: 'pagedown', modifiers: [] },
		],
		[
			{ type: 'computer.press', key: 'comma' },
			{ type: 'press', key: ',', label: 'comma', modifiers: [] },
		],
		[
			{ type: 'computer.press', key: 't' },
			{ type: 'press', key: 't', label: 't', modifiers: [] },
		],
		// One character keeps its case; the helper finds its key and shift on the person's layout.
		[
			{ type: 'computer.press', character: 'A' },
			{ type: 'press', key: 'A', label: 'A', modifiers: [] },
		],
		[
			{ type: 'computer.press', character: 'ş' },
			{ type: 'press', key: 'ş', label: 'ş', modifiers: [] },
		],
		[
			{ type: 'computer.press', key: 'Q' },
			{ type: 'press', key: 'Q', label: 'Q', modifiers: [] },
		],
		// A modifier pressed alone is tapped, fn included.
		[
			{ type: 'computer.press', key: 'cmd' },
			{ type: 'press', key: 'command', label: 'cmd', modifiers: [] },
		],
		[
			{ type: 'computer.press', key: 'fn' },
			{ type: 'press', key: 'fn', label: 'fn', modifiers: [] },
		],
		[
			{ type: 'computer.hold', key: 'fn' },
			{ type: 'hold', modifier: 'fn', label: 'fn' },
		],
		[
			{ type: 'computer.press', key: 'F17' },
			{ type: 'press', key: 'f17', label: 'f17', modifiers: [] },
		],
		[
			{ type: 'computer.press', key: 'help' },
			{ type: 'press', key: 'help', label: 'help', modifiers: [] },
		],
		[
			{ type: 'computer.press', character: ' ' },
			{ type: 'press', key: 'space', label: ' ', modifiers: [] },
		],
		[
			{ type: 'computer.hold', key: 'cmd' },
			{ type: 'hold', modifier: 'command', label: 'cmd' },
		],
		[
			{ type: 'computer.hold', key: 'right_alt' },
			{ type: 'hold', modifier: 'option', label: 'right_alt' },
		],
		[{ type: 'computer.release' }, { type: 'release' }],
		[
			{ type: 'computer.scroll', dy: -120, dx: 0 },
			{ type: 'scroll', dy: -120, dx: 0 },
		],
		// the live session reads the horizontal distance as zero when it is left out.
		[
			{ type: 'computer.scroll', dy: 240 },
			{ type: 'scroll', dy: 240, dx: 0 },
		],
		[
			{ type: 'computer.click', button: 'left' },
			{ type: 'click', button: 'left' },
		],
		[
			{ type: 'computer.click', button: 'right' },
			{ type: 'click', button: 'right' },
		],
		[
			{ type: 'computer.click', button: 'middle' },
			{ type: 'click', button: 'middle' },
		],
		[
			{ type: 'computer.hotkey', name: 'spotlight' },
			{ type: 'hotkey', name: 'spotlight' },
		],
		[
			{ type: 'computer.sleep', ms: 250 },
			{ type: 'sleep', ms: 250 },
		],
		[
			{ type: 'computer.wait', timestamp: 12.5 },
			{ type: 'wait', timestamp: 12.5 },
		],
	])('reads %j', (command, parsed) => {
		expect(parseNativeCommand(command)).toEqual(parsed)
	})

	it.each([
		{ type: 'computer.press', key: 'warp' },
		{ type: 'computer.press', key: 'f21' },
		{ type: 'computer.press', key: 'a', character: 'a' },
		{ type: 'computer.press', character: 'ab' },
		{ type: 'computer.press', character: '\n' },
		{ type: 'computer.hold', key: 'a' },
		{ type: 'computer.release', key: 'cmd' },
		{ type: 'computer.scroll', dy: 1.5, dx: 0 },
		{ type: 'computer.scroll', dy: 0, dx: 0 },
		{ type: 'computer.scroll', dy: 20_000, dx: 0 },
		{ type: 'computer.scroll', dx: 10 },
		{ type: 'computer.scroll', dy: 10, dx: 0, x: 4 },
		{ type: 'computer.click', button: 'back' },
		{ type: 'computer.click' },
		{ type: 'computer.click', button: 'left', x: 4 },
		{ type: 'computer.hotkey', name: 'mission_control' },
		{ type: 'computer.sleep', ms: -1 },
		{ type: 'computer.sleep', ms: 600_000 },
		{ type: 'computer.wait', timestamp: Number.NaN },
	])('refuses %j with a reason and no input', (command) => {
		const parsed = parseNativeCommand(command)
		expect(parsed && 'invalid' in parsed && parsed.invalid.length > 0).toBe(true)
	})

	it('reads nothing that is not a native command', () => {
		expect(parseNativeCommand({ type: 'computer.text', text: 'x' })).toBeUndefined()
		expect(parseNativeCommand(Object.create({ type: 'computer.release' }))).toBeUndefined()
		expect(parseNativeCommand(['computer.release'])).toBeUndefined()
	})

	it('holds modifiers only in its own state, and releases all of them at once', () => {
		const keyboard = new NativeKeyboard()
		expect(keyboard.release()).toBe(false)
		keyboard.hold('shift', 'shift')
		keyboard.hold('cmd', 'command')
		expect(keyboard.modifiers(['shift'])).toEqual(['command', 'shift'])
		expect(keyboard.names()).toEqual(['shift', 'cmd'])
		expect(keyboard.holding('command')).toBe(true)
		expect(keyboard.holding('t')).toBe(false)
		expect(keyboard.release()).toBe(true)
		expect(keyboard.empty).toBe(true)
		expect(keyboard.modifiers()).toEqual([])
	})
})
