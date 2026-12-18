import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { beforeEach, describe, expect, it, vi } from 'vitest'

function element() {
	const classes = new Set<string>()
	return {
		style: { transform: '', setProperty: vi.fn() },
		classList: {
			add: (value: string) => classes.add(value),
			remove: (value: string) => classes.delete(value),
			contains: (value: string) => classes.has(value),
		},
		animate: vi.fn(),
		getAnimations: vi.fn(() => []),
		getBoundingClientRect: () => {
			const match = /translate3d\(([-\d.]+)px,([-\d.]+)px,0\)/u.exec(
				(pointer.style.transform as string) || '',
			)
			return { left: Number(match?.[1] ?? 0), top: Number(match?.[2] ?? 0) }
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
let now = 100
let reduced = false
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
			getElementById: (id: string) =>
				({ pointer, mark, arrow, ripple: ring })[id as 'pointer' | 'mark' | 'arrow' | 'ripple'],
		},
		performance: { now: () => now },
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
	now = 100
	reduced = false
	sendPreviewAck = vi.fn()
	for (const target of [pointer, mark, arrow, ring]) {
		target.style.transform = ''
		target.style.setProperty.mockClear()
		target.classList.remove('visible')
		target.animate.mockClear()
		target.getAnimations.mockClear()
	}
})

describe('virtual pointer entry', () => {
	it('glides toward a bottom-edge target and starts the click ring at arrival', () => {
		onEvent({}, 400, 590, 'move')
		expect(pointer.style.transform).toBe('translate3d(400px,560px,0)')
		expect(pointer.classList.contains('visible')).toBe(true)
		frames.shift()?.(0)
		expect(pointer.style.transform).toBe('translate3d(400px,590px,0)')

		onEvent({}, 400, 590, 'control')
		expect(ring.animate).toHaveBeenCalledOnce()
		expect(ring.animate.mock.calls[0]?.[1]).toMatchObject({ delay: 110, duration: 430 })
	})

	it.each([
		[0, 0],
		[799, 0],
		[0, 599],
		[799, 599],
	])('keeps the entry origin inside the display at edge target %j', (x, y) => {
		onEvent({}, x, y, 'move')
		const origin = /translate3d\(([-\d.]+)px,([-\d.]+)px,0\)/u.exec(pointer.style.transform)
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
		expect(frames).toHaveLength(0)
		expect(ring.animate.mock.calls[0]?.[1]).toMatchObject({ delay: 0, duration: 220 })
	})

	it('cancels an obsolete first approach when a new target arrives', () => {
		onEvent({}, 400, 590, 'move')
		onEvent({}, 500, 200, 'control')
		expect(pointer.style.transform).toBe('translate3d(500px,200px,0)')
		frames.shift()?.(0)
		expect(pointer.style.transform).toBe('translate3d(500px,200px,0)')
		expect(ring.animate.mock.calls[0]?.[1]).toMatchObject({ delay: expect.closeTo(123.45, 1) })
	})

	it('acks only after the target arrives and two renderer frames paint it', async () => {
		onPreview({}, 'preview-1', 400, 590)
		frames.shift()?.(0) // approach frame
		vi.advanceTimersByTime(109)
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

	it('invalidates an old preview acknowledgement when a new target takes over', () => {
		onPreview({}, 'preview-old', 400, 590)
		onPreview({}, 'preview-new', 100, 100)
		while (frames.length) frames.shift()?.(0)
		vi.advanceTimersByTime(200)
		while (frames.length) frames.shift()?.(0)
		expect(sendPreviewAck).toHaveBeenCalledTimes(1)
		expect(sendPreviewAck).toHaveBeenCalledWith(
			'control-pointer-preview-painted',
			'preview-new',
			true,
		)
	})
})
