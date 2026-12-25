import { describe, expect, it } from 'vitest'
import {
	type PlayedSteps,
	type PointerGesture,
	StepPlayer,
	type StepPlayerOptions,
	normToScreen,
	screenToNorm,
	toDevicePixels,
} from '../player.js'
import type { Row } from '../protocol.js'

const CAPTURE = { x: 0, y: 0, w: 1000, h: 500 }
const PLAY = { buttonThreshold: 0.5, cursorDeadzone: 0, scrollThreshold: 0.05, scrollGain: 1 }

function player(options: Partial<StepPlayerOptions> = {}): StepPlayer {
	return new StepPlayer({
		capture: CAPTURE,
		view: CAPTURE,
		play: PLAY,
		requestStride: 4,
		endRule: 'release',
		start: { x: 0, y: 0 },
		maxPressRows: 3,
		...options,
	})
}

/** A step as the server sends it: four rows, read one frame before its first frame. */
function step(rows: Row[], readFrameId = 0, firstFrameId = readFrameId + 1): PlayedSteps {
	return { rows, firstFrameId, readFrameId }
}

const at = (x: number, y: number) => ({ x, y })
const still = (x: number, y: number, left = 0, scroll = 0): Row => [x, y, left, 0, scroll]

/** Ticks `frames` frames from `from`, collecting every gesture. */
function play(p: StepPlayer, from: number, frames: number): PointerGesture[] {
	const gestures: PointerGesture[] = []
	for (let frame = from; frame < from + frames; frame++) gestures.push(...p.tick(frame))
	return gestures
}

describe('screen geometry, as the Python client computes it', () => {
	it('maps fractions to whole display points, never past the last one', () => {
		expect(normToScreen(0, 0, CAPTURE)).toEqual(at(0, 0))
		expect(normToScreen(1, 1, CAPTURE)).toEqual(at(999, 499))
		expect(normToScreen(0.25, 0.5, { x: 100, y: -200, w: 1000, h: 500 })).toEqual(at(350, 50))
		expect(normToScreen(-1, 2, CAPTURE)).toEqual(at(0, 499))
	})

	it('rounds half to even, as Python round does', () => {
		expect(normToScreen(0.5, 0.5, { x: 0, y: 0, w: 3, h: 5 })).toEqual(at(2, 2))
		expect(normToScreen(0.5, 0.5, { x: 0, y: 0, w: 7, h: 9 })).toEqual(at(4, 4))
	})

	it('maps points back to clamped fractions', () => {
		expect(screenToNorm(at(250, 125), CAPTURE)).toEqual([0.25, 0.25])
		expect(screenToNorm(at(-5, 9999), CAPTURE)).toEqual([0, 1])
	})

	it('leaves the scale to the caller', () => {
		expect(toDevicePixels(at(10, 20), 2)).toEqual(at(20, 40))
		expect(() => toDevicePixels(at(1, 1), 0)).toThrow(RangeError)
	})
})

describe('a move only reports a position', () => {
	it('moves the virtual pointer row by row, and repeats nothing', () => {
		const p = player()
		p.take(step([still(0.1, 0.2), still(0.1, 0.2), still(0.3, 0.4), still(0.3, 0.4)]), 0)
		expect(play(p, 0, 4)).toEqual([
			{ kind: 'move', at: at(100, 100) },
			{ kind: 'move', at: at(300, 200) },
		])
		expect(p.position).toEqual(at(300, 200))
		expect(p.released).toBe(false)
		expect(p.stop).toBeUndefined()
	})

	it('moves outside the view without a stop: only a press or a wheel turn is held to it', () => {
		const p = player({ view: { x: 0, y: 0, w: 100, h: 100 } })
		p.take(step([still(0.9, 0.9), still(0.9, 0.9), still(0.9, 0.9), still(0.9, 0.9)]), 0)
		expect(play(p, 0, 4)).toEqual([{ kind: 'move', at: at(900, 450) }])
		expect(p.stop).toBeUndefined()
	})
})

describe('CLICK is one click', () => {
	const click = step([still(0.25, 0.5, 1), still(0.25, 0.5), still(0.25, 0.5), still(0.25, 0.5)])

	it('moves, clicks at the press row and ends the step at the release row', () => {
		const p = player()
		p.take(click, 0)
		expect(p.tick(0)).toEqual([
			{ kind: 'move', at: at(250, 250) },
			{ kind: 'click', at: at(250, 250) },
		])
		expect(p.observe(0).state).toEqual([0.25, 0.5, 1, 0, 0])
		expect(p.released).toBe(false)
		expect(p.tick(1)).toEqual([])
		expect(p.released).toBe(true)
		expect(p.observe(1).state).toEqual([0.25, 0.5, 0, 0, 0])
	})

	it('counts a button only strictly above 0.5', () => {
		const p = player()
		p.take(step([still(0.25, 0.5, 0.5), still(0.25, 0.5), still(0.25, 0.5), still(0.25, 0.5)]), 0)
		expect(play(p, 0, 4)).toEqual([{ kind: 'move', at: at(250, 250) }])
		const q = player()
		q.take(step([still(0.25, 0.5, 0.51), still(0.25, 0.5), still(0.25, 0.5), still(0.25, 0.5)]), 0)
		expect(play(q, 0, 2).map((g) => g.kind)).toEqual(['move', 'click'])
	})

	it('under the status rule, plays on past the release', () => {
		const p = player({ endRule: 'status' })
		p.take(click, 0)
		expect(play(p, 0, 4).map((g) => g.kind)).toEqual(['move', 'click'])
		expect(p.released).toBe(false)
	})

	it('a press outside the view stops the step before any click', () => {
		const p = player({ view: { x: 0, y: 0, w: 200, h: 200 } })
		p.take(click, 0)
		expect(p.tick(0)).toEqual([])
		expect(p.stop).toEqual({ kind: 'outside_view', at: at(250, 250) })
	})

	it('plays a press of a skipped frame', () => {
		const p = player()
		p.take(click, 0)
		// Frame 0 was missed: its press plays first, then frame 1 releases.
		expect(p.tick(1)).toEqual([
			{ kind: 'move', at: at(250, 250) },
			{ kind: 'click', at: at(250, 250) },
		])
		expect(p.released).toBe(true)
	})
})

describe('a gesture without an input path is refused whole, never clicked', () => {
	const cases: [string, Row[], string][] = [
		[
			'DOUBLE_CLICK',
			[still(0.5, 0.5, 1), still(0.5, 0.5), still(0.5, 0.5, 1), still(0.5, 0.5)],
			'double_click',
		],
		[
			'RIGHT_CLICK',
			[[0.5, 0.5, 0, 1, 0], still(0.5, 0.5), still(0.5, 0.5), still(0.5, 0.5)],
			'right_click',
		],
		[
			'HOLD',
			[still(0.5, 0.5, 1), still(0.5, 0.5, 1), still(0.5, 0.5, 1), still(0.5, 0.5, 1)],
			'hold',
		],
		['a drag', [still(0.5, 0.5, 1), still(0.6, 0.5, 1), still(0.6, 0.5), still(0.6, 0.5)], 'hold'],
		[
			'a long press at one point',
			[...Array.from({ length: 60 }, () => still(0.5, 0.5, 1)), still(0.5, 0.5)],
			'hold',
		],
		[
			'a press one row longer than a click',
			[
				still(0.5, 0.5, 1),
				still(0.5, 0.5, 1),
				still(0.5, 0.5, 1),
				still(0.5, 0.5, 1),
				still(0.5, 0.5),
			],
			'hold',
		],
		[
			'a wheel turn with the button down',
			[still(0.5, 0.5, 1), still(0.5, 0.5, 1, -1), still(0.5, 0.5), still(0.5, 0.5)],
			'hold',
		],
		[
			'a press that turns the wheel on its own row',
			[still(0.5, 0.5, 1, 1), still(0.5, 0.5), still(0.5, 0.5), still(0.5, 0.5)],
			'hold',
		],
	]
	it.each(cases)('%s', (_name, rows, gesture) => {
		const p = player()
		const taken = p.take(step(rows), 0)
		expect(taken).toEqual({ kind: 'unsupported', gesture, at: at(500, 250) })
		expect(p.stop).toEqual(taken)
		// Nothing of the step plays, not even a move.
		expect(play(p, 0, rows.length)).toEqual([])
		expect(p.position).toEqual(at(0, 0))
	})

	it('a press held for as many rows as a click may is still one click', () => {
		const p = player()
		p.take(step([still(0.5, 0.5, 1), still(0.5, 0.5, 1), still(0.5, 0.5, 1), still(0.5, 0.5)]), 0)
		expect(play(p, 0, 4)).toEqual([
			{ kind: 'move', at: at(500, 250) },
			{ kind: 'click', at: at(500, 250) },
		])
		expect(p.released).toBe(true)
	})

	it('a wheel value under the threshold with the button down is no wheel turn', () => {
		const p = player()
		p.take(step([still(0.5, 0.5, 1, 0.04), still(0.5, 0.5), still(0.5, 0.5), still(0.5, 0.5)]), 0)
		expect(play(p, 0, 2).map((g) => g.kind)).toEqual(['move', 'click'])
	})

	it('a stop raised on a skipped frame plays nothing after it', () => {
		const p = player({ view: { x: 0, y: 0, w: 100, h: 100 } })
		p.take(
			step([[0.9, 0.9, 0, 0, 1], [0.05, 0.05, 1, 0, 0], [0.05, 0.05, 0, 0, 0], still(0.05, 0.05)]),
			0,
		)
		expect(p.tick(3)).toEqual([])
		expect(p.stop).toEqual({ kind: 'outside_view', at: at(900, 450) })
	})

	it('can play two clicks in one late tick: the session, which knows when each went out, guards them', () => {
		const p = player({ endRule: 'status' })
		const click = [still(0.5, 0.5, 1), still(0.5, 0.5), still(0.5, 0.5), still(0.5, 0.5)]
		p.take(step(click), 0)
		p.take(step(click, 0, 1), 0)
		expect(p.tick(7).filter((g) => g.kind === 'click')).toHaveLength(2)
	})
})

describe('the cursor dead zone, as `apply_deadzone`', () => {
	it('holds the point within the radius, moves past it, and clicks at the held point', () => {
		const p = player({ play: { ...PLAY, cursorDeadzone: 0.05 } })
		p.take(
			step([
				still(0.5, 0.5),
				still(0.52, 0.5),
				still(0.6, 0.5),
				still(0.62, 0.5, 1),
				still(0.62, 0.5),
			]),
			0,
		)
		expect(play(p, 0, 5)).toEqual([
			{ kind: 'move', at: at(500, 250) },
			{ kind: 'move', at: at(600, 250) },
			{ kind: 'click', at: at(600, 250) },
		])
		expect(p.released).toBe(true)
	})
})

describe('SCROLL turns the wheel in whole lines, positive up', () => {
	it('one line per row at full value, at the pointer', () => {
		const p = player({ endRule: 'status' })
		p.take(
			step([still(0.5, 0.5, 0, 1), still(0.5, 0.5, 0, -1), still(0.5, 0.5), still(0.5, 0.5)]),
			0,
		)
		expect(play(p, 0, 4)).toEqual([
			{ kind: 'move', at: at(500, 250) },
			{ kind: 'scroll', at: at(500, 250), lines: 1 },
			{ kind: 'scroll', at: at(500, 250), lines: -1 },
		])
	})

	it('ignores a value under the threshold and gathers fractions by the gain', () => {
		const p = player({ play: { ...PLAY, scrollGain: 0.5 } })
		p.take(
			step([
				still(0.5, 0.5, 0, 0.04),
				still(0.5, 0.5, 0, 1),
				still(0.5, 0.5, 0, 1),
				still(0.5, 0.5),
			]),
			0,
		)
		expect(play(p, 0, 4).filter((g) => g.kind === 'scroll')).toEqual([
			{ kind: 'scroll', at: at(500, 250), lines: 1 },
		])
	})

	it('counts a wheel value from exactly the threshold, as `read_input` does', () => {
		const p = player()
		p.take(step([still(0.5, 0.5, 0, 0.05), still(0.5, 0.5), still(0.5, 0.5), still(0.5, 0.5)]), 0)
		p.tick(0)
		expect(p.observe(0).state[4]).toBe(0.05)
		const q = player({ play: { ...PLAY, scrollGain: 20 } })
		q.take(step([still(0.5, 0.5, 0, 0.05), still(0.5, 0.5), still(0.5, 0.5), still(0.5, 0.5)]), 0)
		expect(q.tick(0)).toEqual([
			{ kind: 'move', at: at(500, 250) },
			{ kind: 'scroll', at: at(500, 250), lines: 1 },
		])
	})

	it('reports the largest wheel value since the last observation', () => {
		const p = player()
		p.take(
			step([still(0.5, 0.5, 0, -0.3), still(0.5, 0.5, 0, 0.2), still(0.5, 0.5), still(0.5, 0.5)]),
			0,
		)
		p.tick(0)
		p.tick(1)
		expect(p.observe(1).state[4]).toBe(-0.3)
		p.tick(2)
		expect(p.observe(2).state[4]).toBe(0)
	})

	it('a wheel turn outside the view stops the step', () => {
		const p = player({ view: { x: 0, y: 0, w: 10, h: 10 } })
		p.take(step([still(0.5, 0.5, 0, 1), still(0.5, 0.5), still(0.5, 0.5), still(0.5, 0.5)]), 0)
		expect(p.tick(0)).toEqual([])
		expect(p.stop).toEqual({ kind: 'outside_view', at: at(500, 250) })
	})
})

describe('requests follow the Python StepPlayer', () => {
	it('asks on the first frame, then once the step is near its end and the stride has passed', () => {
		const p = player()
		const requests: number[] = []
		const observe = (frame: number) => {
			p.tick(frame)
			if (p.observe(frame).request) requests.push(frame)
		}
		observe(0)
		observe(1)
		observe(2)
		// Read at frame 0, first row for frame 2: the next request is due 2 rows before the end.
		p.take(step([still(0.1, 0.1), still(0.1, 0.1), still(0.1, 0.1), still(0.1, 0.1)], 0, 2), 3)
		for (let frame = 3; frame < 8; frame++) observe(frame)
		expect(requests).toEqual([0, 5])
	})

	it('a dropped request does not hold the next one back', () => {
		const p = player()
		p.tick(0)
		expect(p.observe(0).request).toBe(true)
		p.requestDropped(0)
		p.tick(1)
		expect(p.observe(1).request).toBe(true)
	})

	it('asks no more once the step is ending', () => {
		const p = player()
		p.endRequests()
		p.tick(0)
		expect(p.observe(0).request).toBe(false)
	})

	it('refuses a frame that is not after the last', () => {
		const p = player()
		p.tick(2)
		expect(() => p.tick(2)).toThrow(RangeError)
		p.observe(2)
		expect(() => p.observe(1)).toThrow(RangeError)
	})
})
