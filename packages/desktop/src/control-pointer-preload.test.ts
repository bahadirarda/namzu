import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function element() {
	const classes = new Set<string>()
	return {
		style: { transform: '', setProperty: vi.fn() },
		classList: {
			add: (value: string) => classes.add(value),
			remove: (value: string) => classes.delete(value),
			contains: (value: string) => classes.has(value),
		},
		animate: vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => ({
			cancel: vi.fn(),
		})),
		getAnimations: vi.fn(() => []),
		getBoundingClientRect: () => {
			const match = /translate3d\(([-\d.]+)px,([-\d.]+)px,0\)/u.exec(
				(pointer.style.transform as string) || '',
			)
			const x = Number(match?.[1] ?? 0)
			const y = Number(match?.[2] ?? 0)
			return { x, y, left: x, top: y, width: 34, height: 34, right: x + 34, bottom: y + 34 }
		},
	}
}

const pointer = element()
const mark = element()
const arrow = element()
const ring = element()
const frames: FrameRequestCallback[] = []
let onEvent: (_event: unknown, x: number, y: number, kind: string) => void
let onPreview: (_event: unknown, nonce: unknown, x: number, y: number) => void
let reduced = false
let visible = true
let sendPreviewAck = vi.fn()
const source = readFileSync(new URL('./control-pointer-preload.cts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

beforeEach(() => {
	vi.useFakeTimers()
	const ipcRenderer = {
		on: (channel: string, listener: typeof onEvent | typeof onPreview) => {
			if (channel === 'control-pointer') onEvent = listener as typeof onEvent
			if (channel === 'control-pointer-preview') onPreview = listener as typeof onPreview
		},
		send: (channel: string, nonce: string, painted: boolean) =>
			sendPreviewAck(channel, nonce, painted),
	}
	runInNewContext(javascript, {
		require: () => ({ ipcRenderer }),
		exports: {},
		document: {
			get visibilityState() {
				return visible ? 'visible' : 'hidden'
			},
			getElementById: (id: string) =>
				({ pointer, mark, arrow, ripple: ring })[id as 'pointer' | 'mark' | 'arrow' | 'ripple'],
		},
		performance,
		innerWidth: 800,
		innerHeight: 600,
		matchMedia: () => ({ matches: reduced }),
		getComputedStyle: (target: ReturnType<typeof element>) => ({
			opacity: target.classList.contains('visible') ? '1' : '0',
		}),
		requestAnimationFrame: (callback: FrameRequestCallback) => {
			frames.push(callback)
			return frames.length
		},
		setTimeout,
		clearTimeout,
	})
	frames.length = 0
	vi.setSystemTime(0)
	reduced = false
	visible = true
	sendPreviewAck = vi.fn()
	for (const target of [pointer, mark, arrow, ring]) {
		target.style.transform = ''
		target.style.setProperty.mockClear()
		target.classList.remove('visible')
		target.animate.mockClear()
		target.getAnimations.mockClear()
	}
})
afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

describe('virtual pointer entry', () => {
	it('glides toward a bottom-edge target and starts the click ring at arrival', () => {
		onEvent({}, 400, 590, 'move')
		expect(pointer.animate).toHaveBeenCalledExactlyOnceWith(
			[{ transform: 'translate3d(400px,470px,0)' }, { transform: 'translate3d(400px,590px,0)' }],
			expect.objectContaining({ duration: 180 }),
		)
		expect(pointer.classList.contains('visible')).toBe(true)
		expect(pointer.style.transform).toBe('translate3d(400px,590px,0)')

		onEvent({}, 400, 590, 'control')
		expect(ring.animate).toHaveBeenCalledOnce()
		expect(ring.animate.mock.calls[0]?.[1]).toMatchObject({ delay: 180, duration: 430 })
	})

	it.each([
		[0, 0],
		[799, 0],
		[0, 599],
		[799, 599],
	])('keeps the entry origin inside the display at edge target %j', (x, y) => {
		onEvent({}, x, y, 'move')
		const start = pointer.animate.mock.calls[0]?.[0]?.[0]?.transform
		const origin = /translate3d\(([-\d.]+)px,([-\d.]+)px,0\)/u.exec(String(start))
		expect(origin).not.toBeNull()
		const startX = Number(origin?.[1])
		const startY = Number(origin?.[2])
		expect(startX).toBeGreaterThanOrEqual(0)
		expect(startX).toBeLessThan(800)
		expect(startY).toBeGreaterThanOrEqual(0)
		expect(startY).toBeLessThan(600)
	})

	it('uses no glide or delayed ring with reduced motion', () => {
		reduced = true
		onEvent({}, 20, 30, 'click')
		expect(pointer.style.transform).toBe('translate3d(20px,30px,0)')
		expect(pointer.animate).not.toHaveBeenCalled()
		expect(arrow.animate).not.toHaveBeenCalled()
		expect(frames).toHaveLength(0)
		expect(ring.animate.mock.calls[0]?.[1]).toMatchObject({ delay: 0, duration: 220 })
	})
	it('leans into travel, then compresses only the glyph on a control event', () => {
		onEvent({}, 620, 300, 'move')
		expect(arrow.animate.mock.calls[0]?.[0][0]?.transform).toContain('rotate(10deg)')
		expect(arrow.animate.mock.calls[0]?.[0].at(-1)?.transform).toBe('rotate(0deg) scale(1)')
		expect(ring.animate).not.toHaveBeenCalled()
		vi.advanceTimersByTime(100)
		onEvent({}, 620, 300, 'control')
		expect(pointer.animate).toHaveBeenCalledOnce()
		expect(pointer.style.transform).toBe('translate3d(620px,300px,0)')
		expect(arrow.animate.mock.calls[1]?.[0][1]?.transform).toBe('scale(.84)')
		expect(arrow.animate.mock.calls[1]?.[1].delay).toBe(80)
		expect(ring.animate.mock.calls[0]?.[1].delay).toBe(80)
	})
	it('mirrors the compact glyph only near the edge and keeps the same tip', () => {
		onEvent({}, 774, 570, 'move')
		expect(mark.style.transform).toBe('scale(1,1)')
		onEvent({}, 794, 596, 'move')
		expect(mark.style.transform).toBe('scale(-1,-1)')
		expect(pointer.style.transform).toBe('translate3d(794px,596px,0)')
		expect(ring.animate).not.toHaveBeenCalled()
	})

	it('cancels an obsolete first approach when a new target arrives', () => {
		onEvent({}, 400, 590, 'move')
		const first = pointer.animate.mock.results[0]?.value
		vi.spyOn(pointer, 'getBoundingClientRect').mockReturnValueOnce({
			x: 400,
			y: 520,
			left: 400,
			top: 520,
			right: 434,
			bottom: 554,
			width: 34,
			height: 34,
		})
		onEvent({}, 500, 200, 'control')
		expect(first.cancel).toHaveBeenCalledOnce()
		expect(pointer.animate.mock.calls[1]?.[0][0]?.transform).toBe('translate3d(400px,520px,0)')
		expect(pointer.style.transform).toBe('translate3d(500px,200px,0)')
		expect(ring.animate.mock.calls[0]?.[1]).toMatchObject({ delay: expect.closeTo(189.42, 1) })
	})

	it('keeps the first approach noticeable even near the middle of the display', () => {
		onEvent({}, 403, 301, 'move')
		const start = pointer.animate.mock.calls[0]?.[0][0]?.transform
		const origin = /translate3d\(([-\d.]+)px,([-\d.]+)px,0\)/u.exec(String(start))
		expect(Math.hypot(Number(origin?.[1]) - 403, Number(origin?.[2]) - 301)).toBeCloseTo(120)
	})

	it('waits for an in-flight live aim at the verified target without restarting it', () => {
		onEvent({}, 140, 210, 'move')
		vi.advanceTimersByTime(50)
		onPreview({}, 'button', 140, 210)
		expect(pointer.animate).toHaveBeenCalledOnce()
		expect(ring.animate).not.toHaveBeenCalled()
		vi.advanceTimersByTime(129)
		expect(frames).toHaveLength(0)
		vi.advanceTimersByTime(1)
		frames.shift()?.(0)
		frames.shift()?.(0)
		expect(sendPreviewAck).toHaveBeenCalledExactlyOnceWith(
			'control-pointer-preview-painted',
			'button',
			true,
		)
		expect(ring.animate).not.toHaveBeenCalled()
		onEvent({}, 140, 210, 'control')
		expect(ring.animate.mock.calls[0]?.[1]).toMatchObject({ delay: 0 })
	})

	it('moves from the last delivered position after the cursor fades between apps', () => {
		onEvent({}, 150, 580, 'control')
		vi.advanceTimersByTime(6000)
		expect(pointer.classList.contains('visible')).toBe(false)
		onPreview({}, 'next-app', 740, 30)
		expect(pointer.classList.contains('visible')).toBe(true)
		expect(pointer.animate.mock.calls[1]?.[0]).toEqual([
			{ transform: 'translate3d(150px,580px,0)' },
			{ transform: 'translate3d(740px,30px,0)' },
		])
		expect(ring.animate).toHaveBeenCalledOnce()
		vi.advanceTimersByTime(320)
		frames.shift()?.(0)
		frames.shift()?.(0)
		expect(sendPreviewAck).toHaveBeenCalledExactlyOnceWith(
			'control-pointer-preview-painted',
			'next-app',
			true,
		)
	})

	it('acks only after the target arrives and two renderer frames paint it', async () => {
		onPreview({}, 'preview-1', 400, 590)
		vi.advanceTimersByTime(179)
		expect(frames).toHaveLength(0)
		expect(sendPreviewAck).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		frames.shift()?.(0) // frame one after arrival
		expect(sendPreviewAck).not.toHaveBeenCalled()
		frames.shift()?.(0) // frame two after arrival
		expect(sendPreviewAck).toHaveBeenCalledExactlyOnceWith(
			'control-pointer-preview-painted',
			'preview-1',
			true,
		)
	})

	it('leaves a new preview visible past the previous move’s expiry', () => {
		onEvent({}, 400, 590, 'move')
		vi.advanceTimersByTime(2700)
		onPreview({}, 'dock', 400, 590)
		vi.advanceTimersByTime(100)
		expect(pointer.classList.contains('visible')).toBe(true)
		frames.shift()?.(0)
		frames.shift()?.(0)
		expect(sendPreviewAck).toHaveBeenCalledExactlyOnceWith(
			'control-pointer-preview-painted',
			'dock',
			true,
		)
		vi.advanceTimersByTime(2650)
		expect(pointer.classList.contains('visible')).toBe(false)
	})

	it('requires two consecutive frames with the actual glyph visible at the target', () => {
		reduced = true
		onPreview({}, 'dock', 400, 590)
		frames.shift()?.(0)
		visible = false
		frames.shift()?.(0)
		visible = true
		vi.spyOn(arrow, 'getBoundingClientRect').mockReturnValueOnce({
			x: 0,
			y: 0,
			left: 0,
			top: 0,
			width: 0,
			height: 0,
			right: 0,
			bottom: 0,
		})
		frames.shift()?.(0)
		frames.shift()?.(0)
		expect(sendPreviewAck).not.toHaveBeenCalled()
		frames.shift()?.(0)
		expect(sendPreviewAck).toHaveBeenCalledExactlyOnceWith(
			'control-pointer-preview-painted',
			'dock',
			true,
		)
	})

	it('invalidates an old preview acknowledgement when a new target takes over', () => {
		onPreview({}, 'preview-old', 400, 590)
		onPreview({}, 'preview-new', 100, 100)
		while (frames.length) frames.shift()?.(0)
		vi.advanceTimersByTime(320)
		while (frames.length) frames.shift()?.(0)
		expect(sendPreviewAck).toHaveBeenCalledTimes(1)
		expect(sendPreviewAck).toHaveBeenCalledWith(
			'control-pointer-preview-painted',
			'preview-new',
			true,
		)
	})
})
