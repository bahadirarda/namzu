import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveDragPoint, liveMovePoint, livePointerPair } from './live-pointer-pair.js'

const now = 1_800_000_000_000
const capturedAt = now - 150
const captureNtp = capturedAt + 2_208_988_800_000
const size = { width: 2720, height: 765 }
const move = {
	op: 'ready',
	command_id: 'c1',
	input_video_capture_ntp_ms: captureNtp,
	command: { type: 'computer.move', x: { absolute: 2140 }, y: { absolute: 610 } },
}
const click = {
	op: 'ready',
	command_id: 'c2',
	input_video_capture_ntp_ms: captureNtp,
	command: { type: 'computer.click', button: 'left' },
}
const pair = [move, click]
const positioned = (x: unknown, y: unknown) => [
	{ ...move, command: { ...move.command, x, y } },
	click,
]

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(now)
})
afterEach(() => vi.useRealTimers())

describe('live pointer location hint', () => {
	it('keeps the exact pixels and measured size beside the normalized location', () => {
		expect(livePointerPair(pair, size, capturedAt - 1)).toEqual({
			at: { x: 787, y: 797, pixel: { x: 2140, y: 610, ...size } },
			capturedAt,
			captureNtp,
		})
		expect(livePointerPair(pair, size, capturedAt)).toBeUndefined()
		expect(livePointerPair(pair, size, capturedAt + 1)).toBeUndefined()
	})

	it('uses each actual axis, including portrait and the final valid pixel', () => {
		expect(
			livePointerPair(
				positioned({ absolute: 0 }, { absolute: 2719 }),
				{ width: 768, height: 2720 },
				0,
			)?.at,
		).toEqual({ x: 0, y: 999, pixel: { x: 0, y: 2719, width: 768, height: 2720 } })
		expect(
			livePointerPair(
				positioned({ absolute: 816 }, { absolute: 229 }),
				{ width: 1632, height: 458 },
				0,
			)?.at,
		).toEqual({ x: 500, y: 500, pixel: { x: 816, y: 229, width: 1632, height: 458 } })
	})

	it('requires an isolated, ordered move and a single explicit left click', () => {
		for (const updates of [
			[],
			[move],
			[move, click, click],
			[click, move],
			[move, move],
			[click, click],
			[{ ...move, op: 'begin' }, click],
			[move, { ...click, op: 'delta' }],
			[{ ...move, extra: true }, click],
			[move, { ...click, command_id: 'c1' }],
			[move, { ...click, command: { type: 'computer.click' } }],
			[move, { ...click, command: { ...click.command, button: 'right' } }],
			[move, { ...click, command: { ...click.command, type: 'computer.drag' } }],
			[move, { ...click, command: { ...click.command, count: 2 } }],
			[{ ...move, command: { ...move.command, speed: 20 } }, click],
			[{ ...move, command: { ...move.command, type: 'computer.click' } }, click],
			[null, click],
			[move, undefined],
		])
			expect(livePointerPair(updates, size, 0)).toBeUndefined()
	})

	it('limits both ids to the same grammar as the ordered command stream', () => {
		for (const command_id of ['', 'bad id', '-c2', 'C'.repeat(129), 1, null]) {
			expect(livePointerPair([{ ...move, command_id }, click], size, 0)).toBeUndefined()
			expect(livePointerPair([move, { ...click, command_id }], size, 0)).toBeUndefined()
		}
		expect(livePointerPair([move, { ...click, command_id: 'C:1._-' }], size, 0)?.at).toEqual({
			x: 787,
			y: 797,
			pixel: { x: 2140, y: 610, ...size },
		})
	})

	it('rejects mismatched, expired, future or non-integer capture times and malformed floors', () => {
		for (const input_video_capture_ntp_ms of [
			captureNtp - 4850,
			captureNtp + 151,
			captureNtp + 0.5,
			capturedAt,
			String(captureNtp),
			null,
			undefined,
			Number.NaN,
			Number.MAX_SAFE_INTEGER + 1,
		]) {
			expect(
				livePointerPair(
					[
						{ ...move, input_video_capture_ntp_ms },
						{ ...click, input_video_capture_ntp_ms },
					],
					size,
					0,
				),
			).toBeUndefined()
		}
		expect(
			livePointerPair([move, { ...click, input_video_capture_ntp_ms: captureNtp + 1 }], size, 0),
		).toBeUndefined()
		for (const floor of [Number.NaN, -1, 0.5, Number.NEGATIVE_INFINITY])
			expect(livePointerPair(pair, size, floor)).toBeUndefined()
	})

	it('does not infer dimensions, correct invalid coordinates or resolve relative motion', () => {
		expect(livePointerPair(pair, undefined, 0)).toBeUndefined()
		for (const n of [0, -1, 2721, 2720.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(livePointerPair(pair, { ...size, width: n }, 0)).toBeUndefined()
			expect(livePointerPair(pair, { ...size, height: n }, 0)).toBeUndefined()
		}
		for (const axis of [
			0,
			null,
			undefined,
			{ relative: 12 },
			{ absolute: 1, relative: 1 },
			{ absolute: -1 },
			{ absolute: -0 },
			{ absolute: 1.5 },
			{ absolute: '42' },
			{ absolute: Number.NaN },
			{ absolute: Number.MAX_SAFE_INTEGER + 1 },
		]) {
			expect(livePointerPair(positioned(axis, move.command.y), size, 0)).toBeUndefined()
			expect(livePointerPair(positioned(move.command.x, axis), size, 0)).toBeUndefined()
		}
		expect(livePointerPair(positioned({ absolute: 2720 }, move.command.y), size, 0)).toBeUndefined()
		expect(livePointerPair(positioned(move.command.x, { absolute: 765 }), size, 0)).toBeUndefined()
	})

	it('never calls accessors or accepts hidden and inherited fields', () => {
		const getter = vi.fn(() => 42)
		const axis = Object.defineProperty({}, 'absolute', { enumerable: true, get: getter })
		const command = Object.defineProperty({ ...move }, 'command', { get: getter })
		const hidden = Object.defineProperty({ ...click }, 'extra', { value: true })
		const accessor = Object.defineProperty([...pair], '0', { get: getter })
		for (const updates of [
			accessor,
			[command, click],
			[move, hidden],
			[Object.create(move), click],
			positioned(axis, move.command.y),
		])
			expect(livePointerPair(updates, size, 0)).toBeUndefined()
		expect(getter).not.toHaveBeenCalled()
	})
})

describe('a move on its own and a move of a drag', () => {
	const timed = (ms: unknown) => ({ ...move, command: { ...move.command, ms } })
	const offset = (x: unknown, y: unknown) => ({ ...move, command: { type: 'computer.move', x, y } })
	const at = { x: 787, y: 797, pixel: { x: 2140, y: 610, ...size } }

	it('places a timed move where an untimed one goes, and keeps its time for a drag', () => {
		expect(liveMovePoint(move, size, 0)?.at).toEqual(at)
		expect(liveMovePoint(timed(400), size, 0)).toEqual({ at, capturedAt, captureNtp })
		expect(liveDragPoint(timed(400), size, 0, undefined)).toEqual({
			at,
			capturedAt,
			captureNtp,
			ms: 400,
		})
		expect(liveDragPoint(move, size, 0, undefined)?.ms).toBe(0)
		// A null field counts as left out.
		expect(liveDragPoint(timed(null), size, 0, undefined)?.ms).toBe(0)
		for (const ms of [-1, 5001, 1.5, '400', Number.NaN]) {
			expect(liveMovePoint(timed(ms), size, 0)).toBeUndefined()
			expect(liveDragPoint(timed(ms), size, 0, undefined)).toBeUndefined()
		}
		// Another field is ignored: it moves neither the point nor its picture.
		expect(liveMovePoint({ ...move, command: { ...move.command, speed: 20 } }, size, 0)).toEqual({
			at,
			capturedAt,
			captureNtp,
		})
	})

	it('takes an offset only in a drag, from a point measured on a picture of the same size', () => {
		const step = offset({ relative: -140 }, { relative: 5 })
		expect(liveMovePoint(step, size, 0)).toBeUndefined()
		expect(liveDragPoint(step, size, 0, undefined)).toBeUndefined()
		expect(liveDragPoint(step, size, 0, at)?.at.pixel).toEqual({ x: 2000, y: 615, ...size })
		// One axis may stay absolute.
		expect(
			liveDragPoint(offset({ absolute: 10 }, { relative: -10 }), size, 0, at)?.at.pixel,
		).toEqual({ x: 10, y: 600, ...size })
		expect(
			liveDragPoint(step, size, 0, { ...at, pixel: { ...at.pixel, width: 1360 } }),
		).toBeUndefined()
		expect(liveDragPoint(step, size, 0, { x: at.x, y: at.y })).toBeUndefined()
		// The point it reaches stays inside the picture.
		for (const [x, y] of [
			[-2141, 0],
			[580, 0],
			[0, 155],
			[0, -611],
			[0.5, 0],
		])
			expect(liveDragPoint(offset({ relative: x }, { relative: y }), size, 0, at)).toBeUndefined()
		expect(
			liveDragPoint(offset({ relative: 1, absolute: 1 }, { relative: 0 }), size, 0, at),
		).toBeUndefined()
	})
})
