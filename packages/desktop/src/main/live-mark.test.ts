import { describe, expect, it } from 'vitest'
import { parseLiveMark } from './live-mark.js'

const circle = { kind: 'mark', shape: 'circle', at: '0,1000' }
const arrow = { kind: 'mark', shape: 'arrow', at: '700,360', to: '760,360' }

describe('live ink', () => {
	it('maps endpoints independently and accepts horizontal and vertical strokes', () => {
		expect(parseLiveMark(arrow)).toEqual({ kind: 'arrow', x: 700, y: 360, x2: 760, y2: 360 })
		expect(parseLiveMark({ ...arrow, shape: 'line', to: '700,0', color: 'cyan' })).toEqual({
			kind: 'line',
			x: 700,
			y: 360,
			x2: 700,
			y2: 0,
			color: 'cyan',
		})
		expect(parseLiveMark({ ...arrow, shape: 'box', at: '1000,999', to: '0,1' })).toEqual({
			kind: 'box',
			x: 1000,
			y: 999,
			x2: 0,
			y2: 1,
		})
	})
	it('supports the existing ink palette and optional bounded radius', () => {
		expect(parseLiveMark(circle)).toEqual({ kind: 'circle', x: 0, y: 1000 })
		for (const color of [
			'black',
			'blue',
			'cyan',
			'gray',
			'green',
			'orange',
			'primary',
			'purple',
			'red',
			'secondary',
			'white',
			'yellow',
		]) {
			for (const radius of [4, 120])
				expect(parseLiveMark({ ...circle, color, radius })).toEqual({
					kind: 'circle',
					x: 0,
					y: 1000,
					color,
					radius,
				})
		}
	})
	it('only clears on the exact clear command', () => {
		expect(parseLiveMark({ kind: 'mark', shape: 'clear' })).toBe('clear')
		expect(parseLiveMark({ ...circle, shape: 'clear' })).toBeUndefined()
		expect(parseLiveMark({ kind: 'mark', shape: 'clear', color: undefined })).toBeUndefined()
	})
	it('rejects malformed geometry and radius values without coercion', () => {
		for (const at of [
			undefined,
			null,
			[1, 2],
			1,
			'',
			'0',
			'1,',
			'1,2,3',
			'1, 2',
			'1,2\n',
			' 1,2',
			'+1,2',
			'0,-1',
			'0.5,1',
			'1,2e2',
			'01,2',
			'١,٢',
			'1，2',
			'1001,0',
			'0,1001',
		]) {
			expect(parseLiveMark({ ...arrow, at })).toBeUndefined()
			expect(parseLiveMark({ ...arrow, to: at })).toBeUndefined()
		}
		for (const radius of [
			undefined,
			null,
			false,
			'4',
			3,
			4.5,
			121,
			Number.NaN,
			Number.POSITIVE_INFINITY,
		])
			expect(parseLiveMark({ ...circle, radius })).toBeUndefined()
		for (const shape of ['line', 'arrow', 'box'])
			expect(parseLiveMark({ ...arrow, shape, to: arrow.at })).toBeUndefined()
		for (const to of ['700,1', '1,360'])
			expect(parseLiveMark({ ...arrow, shape: 'box', to })).toBeUndefined()
	})
	it('rejects extra fields, invalid shapes, text, actions and unsafe colors', () => {
		for (const input of [
			null,
			[],
			false,
			JSON.stringify(arrow),
			{ ...circle, kind: 'task' },
			{ ...circle, shape: 'text' },
			{ ...circle, shape: 'line' },
			{ ...arrow, radius: 4 },
			{ ...circle, to: '100,100' },
			{ ...circle, label: 'Hi' },
			{ ...arrow, text: 'Hi' },
			{ ...circle, action: 'click' },
			{ ...circle, [Symbol()]: 1 },
			Object.create(circle),
			Object.defineProperty({ ...circle }, 'color', {
				get() {
					throw new Error('unexpected getter')
				},
			}),
		])
			expect(parseLiveMark(input)).toBeUndefined()
		for (const color of [
			undefined,
			null,
			['red'],
			'#fff',
			'Red',
			'red ',
			'__proto__',
			'toString',
			'constructor',
		])
			expect(parseLiveMark({ ...circle, color })).toBeUndefined()
	})
})
