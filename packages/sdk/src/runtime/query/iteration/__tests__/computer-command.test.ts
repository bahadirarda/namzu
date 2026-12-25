import { describe, expect, it, vi } from 'vitest'
import { parseComputerCommand, parseComputerGesture } from '../computer-command.js'

describe('parseComputerCommand', () => {
	it('applies the session limit to every coordinate and keeps the old default without it', () => {
		const options = { maxCoordinate: 32_768, scroll: true }
		for (const line of [
			'click s1 32769,0',
			'scroll s1 0,32769 down 1',
			'scroll+1 s1 32769,0',
			'zoom s1 1,2,32769,4',
		]) {
			expect(parseComputerCommand(line, options)).toBeUndefined()
			expect(parseComputerCommand(line, { scroll: true })).toBeDefined()
		}
		expect(parseComputerCommand('click s7 32768,32768', options)).toMatchObject({
			at: { x: 32_768, y: 32_768 },
		})
		for (const maxCoordinate of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
			expect(parseComputerCommand('click s1 0,0', { maxCoordinate })).toBeUndefined()
	})

	it('requires an advertised click button and supports no held states', () => {
		const options = { mouseClickButtons: ['left', 'right'] as const }
		expect(parseComputerCommand('click s2 4,8 right', options)).toEqual({
			type: 'mouse_click',
			button: 'right',
			screenshot_id: 's2',
			at: { x: 4, y: 8 },
		})
		expect(parseComputerCommand('click s2 4,8 left', options)).toMatchObject({ button: 'left' })
		expect(parseComputerCommand('click s2 4,8 right')).toBeUndefined()
		expect(parseComputerCommand('click s2 4,8 left')).toBeUndefined()
		expect(parseComputerCommand('click s2 4,8', { mouseClickButtons: [] })).toBeUndefined()
		for (const line of [
			'click s2 4,8 middle',
			'clickright s2 4,8',
			'click s2 4,8 right down',
			'click s2 4,8 hold',
			'press right',
			'release right',
		])
			expect(parseComputerCommand(line, options)).toBeUndefined()
	})

	it('converts signed ticks on one advertised wheel axis into one action', () => {
		for (const [ticks, direction] of [
			['+5', 'up'],
			['5,0', 'up'],
			['-5', 'down'],
			['0,5', 'right'],
			['0,+5', 'right'],
			['0,-5', 'left'],
		]) {
			const line = `scroll${ticks} s3 10,20`
			expect(parseComputerCommand(line, { scroll: true })).toEqual({
				type: 'scroll',
				screenshot_id: 's3',
				at: { x: 10, y: 20 },
				amount: 5,
				direction,
			})
			expect(parseComputerCommand(line, { scroll: false })).toBeUndefined()
			expect(parseComputerCommand(line)).toBeUndefined()
		}
		expect(parseComputerCommand('scroll s1 1,2 right 2', { scroll: false })).toBeUndefined()
		for (const line of [
			'scroll3,-1 s3 10,20',
			'scroll0 s3 10,20',
			'scroll0,0 s3 10,20',
			'scroll-51 s3 10,20',
			'scroll0,+51 s3 10,20',
			'scroll-01 s3 10,20',
			'scroll1, s3 10,20',
			'scroll,2 s3 10,20',
			'scroll+ s3 10,20',
			'scroll1.5 s3 10,20',
			'scroll1 s0 10,20',
			'scroll1 s3 10,-1',
		])
			expect(parseComputerCommand(line, { scroll: true })).toBeUndefined()
	})

	it('keeps bounded sleeps relative and preserves an absolute monotonic deadline', () => {
		const now = vi.fn(() => 987.25)
		const options = { now, maxWaitMs: 50 }
		expect(parseComputerCommand('sleep', options)).toEqual({ type: 'wait', ms: 32 })
		expect(parseComputerCommand('sleep0', options)).toEqual({ type: 'wait', ms: 0 })
		expect(parseComputerCommand('sleep50', options)).toEqual({ type: 'wait', ms: 50 })
		expect(now).not.toHaveBeenCalled()
		expect(parseComputerCommand('wait 1037', options)).toEqual({
			type: 'wait',
			ms: 50,
			until_ms: 1037,
		})
		expect(now).toHaveBeenCalledOnce()
		expect(parseComputerCommand('wait 1038', options)).toBeUndefined()
		expect(parseComputerCommand('sleep', { maxWaitMs: 31 })).toBeUndefined()
	})

	it('refuses invalid timing, stale deadlines or unknown wait support', () => {
		const options = { maxWaitMs: 50, now: () => 100 }
		for (const line of [
			'sleep-1',
			'sleep 20',
			'sleep51',
			'sleep0.1',
			'sleep02',
			'sleepNaN',
			'sleep20ms',
			'wait',
			'wait 1',
			'wait 100',
			'wait -1',
			'wait +101',
			'wait 101.5',
			'wait 0101',
			'wait 1e2',
			'wait 101ms',
			'wait Infinity',
			'wait 1700000000000',
			'wait 9007199254740993',
		])
			expect(parseComputerCommand(line, options)).toBeUndefined()
		expect(parseComputerCommand('sleep')).toBeUndefined()
		expect(parseComputerCommand('sleep0', { maxWaitMs: 0 })).toBeUndefined()
		expect(parseComputerCommand('wait 101', { maxWaitMs: 50 })).toBeUndefined()
		for (const n of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
			expect(parseComputerCommand('sleep', { maxWaitMs: n })).toBeUndefined()
			expect(parseComputerCommand('wait 101', { maxWaitMs: 200, now: () => n })).toBeUndefined()
		}
		expect(
			parseComputerCommand('wait 101', {
				maxWaitMs: 50,
				now: () => {
					throw new Error('clock unavailable')
				},
			}),
		).toBeUndefined()
	})

	it('honors unavailable inspection and control reads without switching modes', () => {
		expect(parseComputerCommand('controls 7', { controls: false })).toBeUndefined()
		expect(parseComputerCommand('inspect 7', { inspect: false })).toBeUndefined()
	})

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

	it('binds each additional named key to its own capability and screenshot', () => {
		for (const key of [
			'pageup',
			'pagedown',
			'tab',
			'escape',
			'backspace',
			'space',
			'enter',
			...Array.from({ length: 12 }, (_, i) => `f${i + 1}`),
		]) {
			const line = `key s7 ${key}`
			expect(parseComputerCommand(line)).toBeUndefined()
			expect(
				parseComputerCommand(line, { namedKeys: [key === 'tab' ? 'enter' : 'tab'] }),
			).toBeUndefined()
			expect(parseComputerCommand(line, { namedKeys: [key] })).toEqual({
				type: 'key',
				screenshot_id: 's7',
				keys: key.replace(/^page/u, 'page_'),
				delivery_mode: 'foreground',
			})
		}
		expect(parseComputerCommand('key s7 cmd+right', { namedKeys: [] })).toEqual(
			parseComputerCommand('key s7 cmd+right'),
		)
	})

	it('never extends named keys to arbitrary capabilities, chords, aliases or unbound input', () => {
		const namedKeys = [
			'cmd+enter',
			'shift+tab',
			'a',
			'page_up',
			'f0',
			'f01',
			'f13',
			'ENTER',
			'return',
			'enter enter',
		]
		const options = { namedKeys: [...namedKeys, 'enter'] }
		for (const line of [
			...namedKeys.map((key) => `key s7 ${key}`),
			'press s7 enter',
			'hold s7 enter',
			'key enter',
			'key s0 enter',
			'key s07 enter',
		])
			expect(parseComputerCommand(line, options)).toBeUndefined()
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
	it('checks buttons per gesture and bounds raw and resolved coordinates', () => {
		const options = {
			maxCoordinate: 90,
			mouseClickButtons: ['middle'] as const,
			mouseDragButtons: ['left', 'right'] as const,
		}
		const first = 'move s1 90,0'
		const drag = [first, 'drag right', 'move5,5 s1', 'release']
		expect(parseComputerGesture(drag, undefined, options)).toMatchObject({
			type: 'mouse_drag',
			button: 'right',
		})
		expect(parseComputerGesture(drag)).toBeUndefined()
		expect(parseComputerGesture([first, 'click middle'], undefined, options)).toMatchObject({
			button: 'middle',
		})
		for (const lines of [
			[first, 'click'],
			[first, 'click right'],
			[first, 'drag middle'],
			[first, 'dragright'],
			['move91,0 s1', 'click middle'],
			[first, 'drag', 'move0,91 s1', 'release'],
		])
			expect(parseComputerGesture(lines, undefined, options)).toBeUndefined()
		const resolve = vi.fn(() => ({ x: 91, y: 1 }))
		expect(parseComputerGesture(['move-91,0 s1', 'click middle'], resolve, options)).toBeUndefined()
		expect(resolve).not.toHaveBeenCalled()
		expect(parseComputerGesture(['move+1,0 s1', 'click middle'], resolve, options)).toBeUndefined()
		expect(resolve).toHaveBeenCalledOnce()
	})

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
