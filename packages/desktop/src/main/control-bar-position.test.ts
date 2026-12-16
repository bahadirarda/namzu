import type { Display, Point, Rectangle } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ControlBarPosition } from './control-bar-position.js'

const primary = {
	id: 1,
	bounds: { x: 0, y: 0, width: 1440, height: 900 },
	workArea: { x: 0, y: 24, width: 1440, height: 876 },
	internal: true,
} as Display
const left = {
	id: 2,
	bounds: { x: -800, y: -200, width: 800, height: 600 },
	workArea: { x: -800, y: -176, width: 800, height: 576 },
	internal: false,
} as Display

function fixture(opts: { notch?: boolean; reducedMotion?: boolean; interactive?: boolean } = {}) {
	let cursor: Point = { x: 720, y: 52 }
	let bounds: Rectangle = { x: 0, y: 0, width: 1, height: 1 }
	const setIgnoreMouseEvents = vi.fn()
	const setBounds = vi.fn((next: Partial<Rectangle>) => {
		bounds = { ...bounds, ...next }
	})
	const position = new ControlBarPosition(
		{ getBounds: () => bounds, setBounds, setIgnoreMouseEvents, isDestroyed: () => false },
		{
			getCursorScreenPoint: () => cursor,
			getDisplayMatching: (rect: Rectangle) => (rect.x < 0 ? left : primary),
			getDisplayNearestPoint: (point: Point) => (point.x < 0 ? left : primary),
		},
		{
			notch: () => opts.notch ?? false,
			reducedMotion: () => opts.reducedMotion ?? false,
			interactive: opts.interactive ?? true,
		},
	)
	position.place(78)
	return {
		position,
		setBounds,
		setIgnoreMouseEvents,
		bounds: () => bounds,
		move(x: number, y: number) {
			cursor = { x, y }
			vi.advanceTimersByTime(16)
		},
	}
}

const pill = [{ x: 5, y: 4, width: 450, height: 40, radius: 12 }]

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('floating control-bar positioning', () => {
	it('passes rounded corners and transparent space through, and restores the pill on hover', () => {
		const { position, move, setIgnoreMouseEvents } = fixture()
		position.setHitRegions(pill)
		position.show()
		expect(setIgnoreMouseEvents).not.toHaveBeenCalled()
		move(495, 34)
		expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
		move(510, 42)
		expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
		position.setPointerHeld(true)
		move(520, 100)
		expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
		position.setPointerHeld(false)
		expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
		position.close()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('holds click-through off during drag and animates to the right anchor', () => {
		const { position, move, bounds, setIgnoreMouseEvents } = fixture()
		position.setHitRegions(pill)
		position.show()
		position.beginDrag()
		move(1080, 200)
		expect(bounds()).toMatchObject({ x: 850, y: 178 })
		expect(setIgnoreMouseEvents).not.toHaveBeenCalled()
		position.endDrag()
		move(1080, 200)
		expect(bounds().x).toBeGreaterThan(850)
		expect(bounds().x).toBeLessThan(980)
		vi.advanceTimersByTime(200)
		expect(bounds()).toMatchObject({ x: 980, y: 30 })
		position.hide()
		position.place(160)
		expect(bounds()).toMatchObject({ x: 980, y: 30, height: 160 })
		expect(vi.getTimerCount()).toBe(0)
	})

	it('snaps with no animation when reduced motion is enabled, including on another display', () => {
		const { position, move, bounds } = fixture({ reducedMotion: true })
		position.setHitRegions(pill)
		position.show()
		position.beginDrag()
		move(-780, -170)
		expect(bounds()).toEqual({ x: -800, y: -176, width: 460, height: 78 })
		position.endDrag()
		expect(bounds()).toEqual({ x: -800, y: -170, width: 460, height: 78 })
		position.close()
	})

	it('keeps the eligible notch display centered and leaves a tap at the same position', async () => {
		const notched = {
			...primary,
			bounds: { ...primary.bounds, height: 938 },
			workArea: { ...primary.workArea, y: 38, height: 900 },
		}
		const setBounds = vi.fn()
		let bounds = { x: 490, y: 44, width: 460, height: 78 }
		let cursor = { x: 640, y: 17 }
		const position = new ControlBarPosition(
			{
				getBounds: () => bounds,
				setBounds: (next) => {
					setBounds(next)
					bounds = { ...bounds, ...next }
				},
				setIgnoreMouseEvents: vi.fn(),
				isDestroyed: () => false,
			},
			{
				getCursorScreenPoint: () => cursor,
				getDisplayMatching: () => notched,
				getDisplayNearestPoint: () => notched,
			},
			{
				notch: () => true,
				interactive: true,
				readNotch: async () => ({ x: 610, width: 220, height: 38 }),
			},
		)
		position.place(78)
		await Promise.resolve()
		setBounds.mockClear()
		position.setHitRegions(pill)
		position.show()
		expect(position.docked).toBe(true)
		position.beginDrag()
		position.endDrag()
		position.beginDrag()
		cursor = { x: 1300, y: 800 }
		vi.advanceTimersByTime(16)
		position.endDrag()
		expect(setBounds).not.toHaveBeenCalled()
		position.close()
	})

	it('ignores a notch-like work area with no physical camera cutout', async () => {
		const display = {
			id: 3,
			bounds: { x: -1800, y: -100, width: 1800, height: 1169 },
			workArea: { x: -1720, y: -61, width: 1720, height: 1068 },
			internal: true,
		} as Display
		let bounds = { x: 0, y: 0, width: 1, height: 1 }
		const position = new ControlBarPosition(
			{
				getBounds: () => bounds,
				setBounds: (next) => {
					bounds = { ...bounds, ...next }
				},
				setIgnoreMouseEvents: vi.fn(),
				isDestroyed: () => false,
			},
			{
				getCursorScreenPoint: () => ({ x: -900, y: 0 }),
				getDisplayMatching: () => display,
				getDisplayNearestPoint: () => display,
			},
			{ notch: () => true, readNotch: async () => undefined },
		)
		position.place(78)
		await Promise.resolve()
		expect(bounds).toEqual({ x: -1090, y: -55, width: 460, height: 78 })
		expect(position.docked).toBe(false)
	})

	it('does not change native mouse handling outside the Mac floating mode', () => {
		const { position, setIgnoreMouseEvents } = fixture({ interactive: false })
		position.show()
		position.setHitRegions(pill)
		position.beginDrag()
		expect(setIgnoreMouseEvents).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})
})

it('aligns both wings to the measured camera housing even with a side dock, and returns to the work area when disabled', async () => {
	const display = {
		id: 1,
		bounds: { x: 0, y: 0, width: 1800, height: 1169 },
		workArea: { x: 70, y: 39, width: 1730, height: 1068 },
		internal: true,
	} as Display
	let enabled = true
	let bounds = { ...primary.bounds }
	const readNotch = vi.fn(async () => ({ x: 791, width: 221, height: 38 }))
	const position = new ControlBarPosition(
		{
			getBounds: () => bounds,
			setBounds: (next) => {
				bounds = { ...bounds, ...next }
			},
			setIgnoreMouseEvents: vi.fn(),
			isDestroyed: () => false,
		},
		{
			getCursorScreenPoint: () => ({ x: 860, y: 177 }),
			getDisplayMatching: () => display,
			getDisplayNearestPoint: () => display,
		},
		{ notch: () => enabled, readNotch },
	)
	position.place(78)
	await Promise.resolve()
	expect(bounds).toEqual({ x: 633, y: 0, width: 537, height: 78 })
	expect(position.notch).toEqual({ width: 221, height: 38 })
	position.place(145)
	expect(bounds).toEqual({ x: 633, y: 0, width: 537, height: 145 })
	expect(readNotch).toHaveBeenCalledTimes(1)
	enabled = false
	position.place(145)
	expect(position.notch).toBeUndefined()
	expect(bounds).toEqual({ x: 705, y: 45, width: 460, height: 145 })
})
