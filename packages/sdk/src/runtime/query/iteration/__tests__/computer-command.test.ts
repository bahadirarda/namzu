import { describe, expect, it, vi } from 'vitest'
import { parseComputerCommand, parseComputerGesture } from '../computer-command.js'

describe('parseComputerCommand', () => {
	it.each([
		['windows', { type: 'list_windows' }],
		[
			'front TextEdit|Zaman 2133',
			{ type: 'focus_window_by_title', app: 'TextEdit', title: 'Zaman 2133' },
		],
		['focus W.1', { type: 'focus_window', window_id: 'W.1' }],
		['view W-1', { type: 'screenshot', window_id: 'W-1' }],
		['inspect W:1', { type: 'screenshot', window_id: 'W:1', detail: 'high' }],
		['controls W:1', { type: 'ui_snapshot', window_id: 'W:1', full: true }],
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

	it.each(['left', 'right', 'up', 'down'])(
		'binds a bounded scroll %s to the image',
		(direction) => {
			for (const amount of [1, 50]) {
				expect(parseComputerCommand(['scroll s12 7,0', direction, amount].join(' '))).toEqual({
					type: 'scroll',
					screenshot_id: 's12',
					at: { x: 7, y: 0 },
					direction,
					amount,
				})
			}
		},
	)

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
			'inspect W extra',
			'controls',
			'scroll s0 3,7 down 1',
			'scroll s1 3,7 next 1',
			'scroll s1 3,7 down 0',
			'scroll s1 3,7 down 01',
			'scroll s1 3,7 down 51',
			'scroll s1 3,7 down -1',
			'scroll s1 3,7 down 1.5',
			'scroll s1 3,100001 right 1',
			'scroll s1 3,7 down 3 extra',
			'move s1 2,3',
			'move2,3 s1',
			'drag',
			'release',
			'click',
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

describe('parseComputerGesture', () => {
	it('resolves only a signed destination against the absolute start on the same image', () => {
		const resolve = vi.fn(() => ({ x: 15, y: 10 }))
		const lines = ['move s3 5,20', 'drag', 'move+10,-10 s3', 'release']
		expect(parseComputerGesture(lines)).toBeUndefined()
		expect(parseComputerGesture(lines.slice(0, 3), resolve)).toBe('wait')
		expect(parseComputerGesture(['move5,20 s3', 'click'], resolve)).toMatchObject({
			type: 'mouse_click',
		})
		expect(resolve).not.toHaveBeenCalled()
		expect(parseComputerGesture(lines, resolve)).toEqual({
			type: 'mouse_drag',
			screenshot_id: 's3',
			from: { x: 5, y: 20 },
			to: { x: 15, y: 10 },
			button: 'left',
		})
		expect(resolve).toHaveBeenCalledExactlyOnceWith('s3', { x: 5, y: 20 }, '+10', '-10')
	})

	it('never resolves malformed offsets or coordinates for a different frame', () => {
		const resolve = vi.fn(() => ({ x: 11, y: 12 }))
		for (const end of [
			'move+1,-1 s2',
			'move+01,2 s1',
			'move+1,02 s1',
			'move1,+ s1',
			'move--1,1 s1',
			'move+1,2.5 s1',
			'move1,-100001 s1',
			'move+9007199254740993,2 s1',
		])
			expect(parseComputerGesture(['move+1,7 s1', 'drag', end, 'release'], resolve)).toBeUndefined()
		expect(resolve).not.toHaveBeenCalled()
	})

	it('requires a usable absolute point from the verified resolver', () => {
		const click = ['move s3 -5,12', 'click']
		const resolve = vi.fn(() => ({ x: 0, y: 12 }))
		expect(parseComputerGesture(click, resolve)).toEqual({
			type: 'mouse_click',
			screenshot_id: 's3',
			at: { x: 0, y: 12 },
			button: 'left',
		})
		expect(resolve).toHaveBeenCalledExactlyOnceWith('s3', undefined, '-5', '12')
		for (const x of [
			-1,
			0.5,
			Number.NaN,
			100001,
			Number.POSITIVE_INFINITY,
			Number.MAX_SAFE_INTEGER + 1,
		])
			expect(parseComputerGesture(click, () => ({ x, y: 12 }))).toBeUndefined()
		expect(parseComputerGesture(click, () => undefined)).toBeUndefined()
		expect(
			parseComputerGesture(click, () => {
				throw new Error('stale')
			}),
		).toBeUndefined()
	})

	it('keeps an incomplete gesture inert until the final click or release', () => {
		const move = 'move3,7 s12'
		const drag = [move, 'drag', 'move s12 8,9', 'release']
		for (let end = 1; end < drag.length; end++)
			expect(parseComputerGesture(drag.slice(0, end))).toBe('wait')
		expect(parseComputerGesture([move, 'click'])).toEqual({
			type: 'mouse_click',
			screenshot_id: 's12',
			at: { x: 3, y: 7 },
			button: 'left',
		})
		expect(parseComputerGesture(drag)).toEqual({
			type: 'mouse_drag',
			screenshot_id: 's12',
			from: { x: 3, y: 7 },
			to: { x: 8, y: 9 },
			button: 'left',
		})
	})

	it('rejects malformed, mismatched, zero-length and compound gestures', () => {
		const start = 'move s1 1,2'
		for (const lines of [
			[],
			['move s01 1,2', 'click'],
			['move s1 1,02', 'click'],
			['move 1,2 s1', 'click'],
			['move-1,2 s1', 'click'],
			['move+1,2 s1', 'click'],
			['move1,100001 s1', 'click'],
			[start, 'click', 'click'],
			[start, 'click s1 3,4'],
			[start, 'drag', 'release'],
			[start, 'drag', 'move3,4 s2', 'release'],
			[start, 'drag', start, 'release'],
			[start, 'drag', 'move3,4 s1', 'click'],
			[start, 'drag', 'move3,4 s1', 'release', 'click'],
		])
			expect(parseComputerGesture(lines)).toBeUndefined()
	})
})
