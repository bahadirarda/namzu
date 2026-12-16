import { describe, expect, it } from 'vitest'
import { parseComputerCommand } from '../computer-command.js'

describe('parseComputerCommand', () => {
	it.each([
		['windows', { type: 'list_windows' }],
		[
			'front TextEdit|Zaman 2133',
			{ type: 'focus_window_by_title', app: 'TextEdit', title: 'Zaman 2133' },
		],
		['focus W.1', { type: 'focus_window', window_id: 'W.1' }],
		['view W-1', { type: 'screenshot', window_id: 'W-1' }],
		['inspect W:1', { type: 'ui_snapshot', window_id: 'W:1', full: true }],
		[
			'click s1 626,130',
			{
				type: 'mouse_click',
				screenshot_id: 's1',
				at: { x: 626, y: 130 },
				button: 'left',
			},
		],
		[
			'text s12 Selam  ',
			{
				type: 'type_text',
				screenshot_id: 's12',
				text: 'Selam  ',
				delivery_mode: 'foreground',
			},
		],
		[
			'backspace s1 1',
			{
				type: 'key',
				screenshot_id: 's1',
				keys: 'backspace',
				delivery_mode: 'foreground',
			},
		],
		[
			'key s2 cmd+right',
			{
				type: 'key',
				screenshot_id: 's2',
				keys: 'cmd+right',
				delivery_mode: 'foreground',
			},
		],
		[
			'zoom s3 1,2,300,400',
			{
				type: 'zoom',
				screenshot_id: 's3',
				region: { x: 1, y: 2, width: 300, height: 400 },
			},
		],
	])('parses %s', (line, expected) => {
		expect(parseComputerCommand(line)).toEqual(expected)
	})

	it('makes repeated backspaces an ordered foreground batch', () => {
		expect(parseComputerCommand('backspace s1 3')).toEqual({
			type: 'batch',
			screenshot_id: 's1',
			actions: Array.from({ length: 3 }, () => ({
				type: 'key',
				keys: 'backspace',
				delivery_mode: 'foreground',
			})),
		})
	})

	it('rejects unlisted keys, invalid frame ids and invalid counts', () => {
		for (const line of [
			'key s1 escape',
			'key s0 end',
			'key s01 home',
			'backspace s1 0',
			'backspace s1 21',
		])
			expect(parseComputerCommand(line)).toBeUndefined()
	})

	it('rejects malformed commands, coordinates and rectangles', () => {
		for (const line of [
			'Focus W',
			'front  |Untitled',
			'front TextEdit| ',
			'focus  W',
			'focus W extra',
			'click s1 01,2',
			'click s1 -1,2',
			'click s1 100001,2',
			'zoom s1 1,2,0,3',
			'zoom s1 1,2,3,100001',
			'text s1',
			'backspace s1 2 extra',
		])
			expect(parseComputerCommand(line)).toBeUndefined()
		expect(parseComputerCommand('click s1 0,0')).toEqual({
			type: 'mouse_click',
			screenshot_id: 's1',
			at: { x: 0, y: 0 },
			button: 'left',
		})
	})

	it('rejects control characters and commands over 4000 characters', () => {
		expect(parseComputerCommand('text s1 hello\nworld')).toBeUndefined()
		expect(parseComputerCommand('text s1 hello\u2028world')).toBeUndefined()
		expect(parseComputerCommand(`text s1 ${'x'.repeat(4_000)}`)).toBeUndefined()
		expect(parseComputerCommand(`text s1 ${'x'.repeat(3_990)}`)).toBeDefined()
	})
})
