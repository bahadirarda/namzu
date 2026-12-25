import { describe, expect, it } from 'vitest'
import { type LiveDrawing, liveDrawingSvg, parseLiveDrawing } from './live-drawing.js'
import { parseNativeCommand } from './screen-native-commands.js'

const picture = { width: 1600, height: 900 }
const display = { width: 800, height: 450 }

function drawn(command: Record<string, unknown>): LiveDrawing {
	const drawing = parseLiveDrawing(command)
	if (!drawing || 'invalid' in drawing) throw new Error('not a drawing')
	return drawing
}
const svg = (command: Record<string, unknown>) => liveDrawingSvg(drawn(command), picture, display)

describe('reading a drawing command', () => {
	it.each([
		{ type: 'computer.label', at: [640, 320], text: 'Start here' },
		{ type: 'computer.label', at: [118.5, 67], text: 'A', style: { color: 'primary' } },
		{ type: 'computer.box', from: [1, 2], to: [30, 40], drawing_id: 'a_1' },
		{ type: 'computer.rect', from: [1, 2], to: [30, 40], style: { stroke: '#FF0000', width: 4 } },
		{ type: 'computer.fill', from: [1, 2], to: [30, 40], style: { fill: '#11223344' } },
		{ type: 'computer.line', from: [1, 2], to: [1, 40] },
		{ type: 'computer.platter', from: [1, 2], to: [30, 40] },
		{ type: 'computer.circle', center: [10, 20], radius: 5 },
		{ type: 'computer.arc', center: [10, 20], radius: 5, start_degrees: 0, end_degrees: 90 },
		{
			type: 'computer.polyline',
			points: [
				[1, 2],
				[3, 4],
				[5, 6],
			],
		},
	])('takes $type as the session sends it', (command) => {
		expect(parseNativeCommand(command)).toMatchObject({ type: 'draw' })
		expect(svg(command)).toMatch(/^<(?:g|rect|text) /u)
	})

	it.each([
		{ type: 'computer.label', at: { x: 1, y: 2 }, text: 'A' },
		{ type: 'computer.label', at: [1, 2], text: '  ' },
		{ type: 'computer.label', at: [1, 2], text: 'x'.repeat(501) },
		{ type: 'computer.label', at: [1, 2], text: 'A', style: { color: 'url(#a)' } },
		{ type: 'computer.label', at: [1, 2], text: 'A', style: { text_style: 'constructor' } },
		{ type: 'computer.label', at: [1, 2], text: 'A', drawing_id: '"><script>' },
		{ type: 'computer.box', from: [1, 2], to: [1, 40] },
		{ type: 'computer.box', from: [-1, 2], to: [10, 40] },
		{ type: 'computer.line', from: [1, 2], to: [1, 2] },
		{ type: 'computer.circle', center: [1, 2], radius: 0 },
		{ type: 'computer.arc', center: [1, 2], radius: 4, start_degrees: 9, end_degrees: 9 },
		{ type: 'computer.polyline', points: [[1, 2]] },
		{ type: 'computer.polyline', points: [[1, 2], [3]] },
	])('refuses a drawing it cannot place or read (%#)', (command) => {
		expect(parseNativeCommand(command)).toHaveProperty('invalid')
	})

	it('ignores a field it does not know, and never writes it', () => {
		const out = svg({ type: 'computer.label', at: [1, 2], text: 'A', onclick: 'alert(1)' })
		expect(out).toContain('A')
		expect(out).not.toContain('onclick')
		expect(out).not.toContain('alert')
	})

	it('leaves every other command alone and clears only on a plain clear', () => {
		expect(parseLiveDrawing({ type: 'computer.ink' })).toBeUndefined()
		expect(parseLiveDrawing({ type: 'constructor' })).toBeUndefined()
		expect(parseNativeCommand({ type: 'computer.annotations.clear' })).toEqual({
			type: 'clearDrawings',
		})
		expect(parseNativeCommand({ type: 'computer.annotations.clear', id: 1 })).toHaveProperty(
			'invalid',
		)
	})
})

describe('placing a drawing', () => {
	it('scales the picture to the display', () => {
		expect(svg({ type: 'computer.box', from: [100, 200], to: [400, 320] })).toContain(
			'x="50" y="100" width="150" height="60"',
		)
		expect(svg({ type: 'computer.circle', center: [100, 200], radius: 40 })).toContain(
			'cx="50" cy="100" r="20"',
		)
	})

	it.each([
		{ type: 'computer.label', at: [1601, 10], text: 'A' },
		{ type: 'computer.box', from: [10, 10], to: [20, 901] },
		{ type: 'computer.circle', center: [10, 901], radius: 4 },
		{
			type: 'computer.polyline',
			points: [
				[1, 2],
				[1700, 4],
			],
		},
	])('draws nothing for a place outside the picture (%#)', (command) => {
		expect(svg(command)).toBeUndefined()
	})

	it('writes text as text, whatever it holds', () => {
		const out = svg({
			type: 'computer.label',
			at: [10, 10],
			text: '<img src=x onerror=alert(1)> & "ç" [[sf:star.fill]]\u0007',
		})
		expect(out).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; "ç"')
		expect(out).not.toContain('<img')
		expect(out).not.toContain('sf:')
		expect(out).not.toContain('\u0007')
	})

	it('never wraps or moves a long label, so nothing jumps while its words arrive', () => {
		const rows = (text: string) => [
			...(svg({ type: 'computer.label', at: [1590, 890], text }) ?? '').matchAll(
				/<tspan x="([\d.]+)" y="([\d.]+)">/gu,
			),
		]
		const short = rows('word')
		const long = rows('word '.repeat(60).trim())
		expect(long).toHaveLength(1)
		expect(long[0]?.slice(1)).toEqual(short[0]?.slice(1))
	})

	it('keeps the lines of a label and its text style', () => {
		const out = svg({
			type: 'computer.label',
			at: [100, 100],
			text: 'One\nTwo',
			style: { text_style: 'large_title', color: 'red' },
		})
		expect(out).toContain('font-size="26"')
		// A named colour follows the person's light or dark appearance.
		expect(out).toContain('fill:light-dark(#ff3b30,#ff453a)')
		expect(out?.match(/<tspan/gu)).toHaveLength(2)
	})
})
