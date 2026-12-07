import { describe, expect, it } from 'vitest'
import {
	ZOOM_MAX,
	ZOOM_MIN,
	clampZoom,
	classifyReplyImage,
	dataUrlMediaType,
	fitScale,
	isDataImage,
	replyImageName,
	stepZoom,
	turnQuarter,
	wheelZoom,
} from './reply-image.js'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('classifyReplyImage', () => {
	it('shows a raster data address as it is', () => {
		expect(classifyReplyImage(PNG)).toEqual({ kind: 'data', url: PNG })
	})
	it('refuses a data address that is not a raster picture', () => {
		expect(classifyReplyImage('data:image/svg+xml;base64,PHN2Zz4=').kind).toBe('none')
		expect(classifyReplyImage('data:text/html;base64,PGI+').kind).toBe('none')
		expect(isDataImage('data:image/png;base64,@@@')).toBe(false)
	})
	it('keeps every web address inert', () => {
		expect(classifyReplyImage('https://example.com/a.png').kind).toBe('remote')
		expect(classifyReplyImage('//example.com/a.png').kind).toBe('remote')
	})
	it('reads paths, file addresses and drive paths through the host', () => {
		expect(classifyReplyImage('shots/a%20b.png')).toEqual({ kind: 'file', path: 'shots/a b.png' })
		expect(classifyReplyImage('/tmp/a.png')).toEqual({ kind: 'file', path: '/tmp/a.png' })
		expect(classifyReplyImage('file:///tmp/a%20b.png')).toEqual({
			kind: 'file',
			path: '/tmp/a b.png',
		})
		expect(classifyReplyImage('C:\\pics\\a.png')).toEqual({ kind: 'file', path: 'C:\\pics\\a.png' })
	})
	it('names nothing for an empty or foreign address', () => {
		expect(classifyReplyImage(undefined).kind).toBe('none')
		expect(classifyReplyImage('  ').kind).toBe('none')
		expect(classifyReplyImage('javascript:alert(1)').kind).toBe('none')
		expect(classifyReplyImage('file://server/share/a.png').kind).toBe('none')
	})
})

describe('replyImageName and dataUrlMediaType', () => {
	it('uses the file name, else the alt text, with the picture type', () => {
		expect(replyImageName({ kind: 'file', path: 'a/b/shot.png' }, 'x')).toBe('shot.png')
		expect(replyImageName({ kind: 'data', url: PNG }, 'A chart: Q1/Q2!', 'image/jpeg')).toBe(
			'A chart Q1 Q2.jpg',
		)
		expect(replyImageName({ kind: 'none' }, '', undefined)).toBe('image.png')
	})
	it('reads the declared type', () => {
		expect(dataUrlMediaType(PNG)).toBe('image/png')
	})
})

describe('zoom and rotation', () => {
	it('steps in and out and stays inside the limits', () => {
		expect(stepZoom(1, 1)).toBeCloseTo(1.25)
		expect(stepZoom(1, -1)).toBeCloseTo(0.8)
		expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX)
		expect(stepZoom(ZOOM_MIN, -1)).toBe(ZOOM_MIN)
		expect(clampZoom(100)).toBe(ZOOM_MAX)
	})
	it('turns by quarters and wraps', () => {
		expect(turnQuarter(0, 1)).toBe(90)
		expect(turnQuarter(270, 1)).toBe(0)
		expect(turnQuarter(0, -1)).toBe(270)
	})
	it('fits a picture as turned, never above its own size', () => {
		const room = { width: 400, height: 300 }
		expect(fitScale({ width: 800, height: 300 }, room, 0)).toBeCloseTo(0.5)
		expect(fitScale({ width: 100, height: 50 }, room, 0)).toBe(1)
		// Turned a quarter, a wide picture becomes tall and the height decides.
		expect(fitScale({ width: 800, height: 300 }, room, 90)).toBeCloseTo(300 / 800)
		expect(fitScale({ width: 0, height: 0 }, room, 0)).toBe(1)
	})
	it('zooms with the wheel in both directions', () => {
		expect(wheelZoom(1, -100)).toBeGreaterThan(1)
		expect(wheelZoom(1, 100)).toBeLessThan(1)
		expect(wheelZoom(2, 0)).toBe(2)
	})
})
