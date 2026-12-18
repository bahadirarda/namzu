import { EventEmitter } from 'node:events'
import type { Display } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ windows: [] as TestWindow[], load: vi.fn() }))

class TestWindow extends EventEmitter {
	webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() })
	setAlwaysOnTop = vi.fn()
	setVisibleOnAllWorkspaces = vi.fn()
	setIgnoreMouseEvents = vi.fn()
	setContentProtection = vi.fn()
	showInactive = vi.fn(() => {
		this.visible = true
	})
	private visible = false
	private destroyed = false
	destroy = vi.fn(() => {
		this.destroyed = true
		this.emit('closed')
	})

	constructor(readonly options: unknown) {
		super()
		fake.windows.push(this)
	}

	isDestroyed() {
		return this.destroyed
	}

	isVisible() {
		return this.visible && !this.destroyed
	}

	loadURL(url: string): Promise<void> {
		return fake.load(url)
	}
}

const screen = new EventEmitter()
vi.doMock('electron', () => ({ BrowserWindow: TestWindow, screen }))
const { ControlInk } = await import('./control-ink.js')

const display = {
	id: 4,
	bounds: { x: -1000, y: 120, width: 1000, height: 800 },
} as Display
const circle = { kind: 'circle', x: 100, y: 100, radius: 20 } as const

function image(at = 0): string {
	const url = fake.load.mock.calls[at]?.[0]
	expect(url).toMatch(/^data:image\/svg\+xml;base64,/u)
	return Buffer.from(url.split(',')[1], 'base64').toString()
}

function bubbles(svg: string) {
	return Array.from(
		svg.matchAll(
			/<g class="label"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/gu,
		),
		([, x, y, w, h]) => ({
			x: Number(x),
			y: Number(y),
			width: Number(w),
			height: Number(h),
		}),
	)
}

beforeEach(() => {
	fake.windows.length = 0
	fake.load.mockReset().mockResolvedValue(undefined)
	vi.useFakeTimers()
})
afterEach(() => {
	screen.removeAllListeners()
	vi.useRealTimers()
})

describe('ControlInk', () => {
	it('renders the extended palette and outlines black marks for dark backgrounds', () => {
		const ink = new ControlInk()
		const colors = ['black', 'cyan', 'gray', 'orange', 'primary', 'purple', 'secondary'] as const
		ink.show(
			display,
			colors.map((color) => ({ ...circle, color })),
		)
		const svg = image()
		expect(svg).toContain('stroke="#ffffff" stroke-width="7"')
		expect(svg).toContain('stroke="#000000" stroke-width="4"')
		const strokes = svg.match(/stroke="#[0-9a-f]{6}" stroke-width="4"/gu)
		expect(new Set(strokes).size).toBe(colors.length)
		ink.clear()
	})

	it('never interpolates a supplied color or inherited property into SVG', () => {
		const ink = new ControlInk()
		const inputs = ['constructor', '__proto__', 'url(external)', 'red"/><script/>', ['black']]
		ink.show(
			display,
			inputs.map((color) => ({ ...circle, color: color as 'blue' })),
		)
		const svg = image()
		expect(svg.match(/stroke="#42c7ff" stroke-width="4"/gu)).toHaveLength(inputs.length)
		expect(svg).not.toMatch(/constructor|__proto__|external|<script|function/u)
		ink.clear()
	})

	it('draws only inert SVG on the requested display and lets mouse clicks through', async () => {
		const ink = new ControlInk()
		ink.show(display, [
			{ ...circle, label: '</text><script>alert("private")</script><image href="external"/>' },
			{ kind: 'line', x: 0, y: 0, x2: 1000, y2: 1000, color: 'green' },
			{ kind: 'arrow', x: 200, y: 375, x2: 800, y2: 375, color: 'red' },
			{ kind: 'box', x: 800, y: 500, x2: 100, y2: 100, color: 'white' },
		])
		const window = fake.windows[0]
		expect(window?.options).toMatchObject({
			...display.bounds,
			show: false,
			frame: false,
			transparent: true,
			focusable: false,
			webPreferences: {
				partition: 'control-ink',
				javascript: false,
				nodeIntegration: false,
				sandbox: true,
			},
		})
		expect(window?.setIgnoreMouseEvents).toHaveBeenCalledExactlyOnceWith(true)
		expect(window?.setContentProtection).toHaveBeenCalledExactlyOnceWith(true)
		expect(window?.webContents.setWindowOpenHandler.mock.calls[0]?.[0]()).toEqual({
			action: 'deny',
		})
		const preventDefault = vi.fn()
		window?.webContents.emit('will-navigate', { preventDefault })
		expect(preventDefault).toHaveBeenCalledOnce()
		const svg = image()
		expect(svg).toContain('viewBox="0 0 1000 800"')
		expect(svg).toContain('<circle cx="100" cy="80" r="16" pathLength="1"/>')
		expect(svg).toContain('M 0 0 L 1000 800')
		expect(svg).toContain('M 200 300 L 800 300" pathLength="1"/><path class="tip"')
		expect(svg).toContain('<rect x="100" y="80" width="700" height="320"')
		expect(svg).toContain('&lt;/text&gt;&lt;script&gt;')
		expect(svg).not.toMatch(/<script|<image|<animate/u)
		await Promise.resolve()
		expect(window?.showInactive).toHaveBeenCalledOnce()
		await vi.advanceTimersByTimeAsync(5000)
		expect(window?.destroy).toHaveBeenCalledOnce()
		expect(screen.listenerCount('display-removed')).toBe(0)
	})

	it('reveals strokes only when motion is permitted, with a delayed arrowhead and label', () => {
		const ink = new ControlInk()
		ink.show(display, [
			{ ...circle, label: 'Örnek' },
			{ kind: 'line', x: 100, y: 200, x2: 300, y2: 200 },
			{ kind: 'arrow', x: 200, y: 375, x2: 800, y2: 375 },
			{ kind: 'box', x: 800, y: 500, x2: 100, y2: 100 },
		])
		const svg = image()
		const motion = svg.match(
			/@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/u,
		)?.[1]
		expect(motion).toContain('animation: trace')
		expect(motion).toContain('.ink .tip')
		expect(motion).toContain('animation-delay:')
		expect(motion).toContain('animation: appear')
		expect(svg).toContain('stroke-dashoffset: 1')
		expect(svg).toContain('stroke-dashoffset: 0')
		expect(svg.match(/pathLength="1"/gu)).toHaveLength(10)
		expect(svg.replace(/<style>[\s\S]*?<\/style>/u, '')).not.toMatch(
			/animation|stroke-dash|opacity="0"/u,
		)
		expect(svg).not.toMatch(/@import|url\(|<script|<animate|<foreignObject|<image|href=/u)
		ink.clear()
	})

	it('fits text to a compact high-contrast bubble near the arrow tip, clear of the object', () => {
		const ink = new ControlInk()
		ink.show(display, [
			{ kind: 'arrow', x: 100, y: 375, x2: 800, y2: 375, label: 'Aç' },
			{ ...circle, label: 'Yeni görüşme' },
			{ kind: 'box', x: 300, y: 0, x2: 500, y2: 100, label: 'Hitap' },
		])
		const svg = image()
		const [arrow, round, box] = bubbles(svg)
		expect(arrow.x + arrow.width / 2).toBe(800)
		expect(arrow.y + arrow.height).toBeLessThan(300)
		expect(arrow.width).toBeLessThan(round.width)
		expect(round.y + round.height).toBeLessThan(80 - 16)
		expect(box.y).toBeGreaterThan(80)
		expect(svg).toContain('height="26" rx="13" fill="#ffffff"')
		expect(svg).toContain('font-size="13" font-weight="500" fill="#111318"')
		expect(svg).toContain('lengthAdjust="spacingAndGlyphs">Yeni görüşme</text>')
		ink.clear()
	})

	it('keeps wide labels inside small displays and omits labels when even one line cannot fit', () => {
		const ink = new ControlInk()
		const small = { ...display, bounds: { ...display.bounds, width: 140, height: 80 } }
		const corners = [
			[0, 0],
			[0, 1000],
			[1000, 0],
			[1000, 1000],
		]
		ink.show(
			small,
			corners.map(([x, y]) => ({ ...circle, x, y, label: '東京🌍'.repeat(24) })),
		)
		const svg = image()
		expect(svg.match(/…<\/text>/gu)).toHaveLength(4)
		expect(bubbles(svg)).toHaveLength(4)
		for (const bubble of bubbles(svg)) {
			expect(bubble.x).toBeGreaterThanOrEqual(8)
			expect(bubble.y).toBeGreaterThanOrEqual(8)
			expect(bubble.x + bubble.width).toBeLessThanOrEqual(132)
			expect(bubble.y + bubble.height).toBeLessThanOrEqual(72)
		}
		ink.show({ ...small, bounds: { ...small.bounds, height: 20 } }, [{ ...circle, label: 'Name' }])
		expect(image(1)).toContain('<circle')
		expect(image(1)).not.toContain('<text')
		ink.clear()
	})

	it('limits the mark count and label code points, keeping supplied markup and control characters inert', () => {
		const ink = new ControlInk()
		const label = '🌱'.repeat(48)
		ink.show(
			display,
			Array.from({ length: 30 }, (_, i) => ({
				...circle,
				label: i ? `${label}hidden` : '\u202e</style>\u0000&<svg onload="bad"/>',
			})),
		)
		const svg = image()
		expect(bubbles(svg)).toHaveLength(24)
		expect(svg).toContain(`>${label}</text>`)
		expect(svg).toContain('&lt;/style&gt; &amp;&lt;svg onload="bad"/&gt;')
		expect(svg).not.toMatch(/hidden|\u202e|<svg onload/u)
		expect(svg.match(/<\/style>/gu)).toHaveLength(1)
		ink.clear()
	})

	it('dismisses stalled loads and replaces only the matching display overlay', async () => {
		const ink = new ControlInk()
		let loadFirst: (() => void) | undefined
		fake.load.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				loadFirst = resolve
			}),
		)
		const replaced = ink.show(display, [circle])
		ink.show({ ...display, id: 5 }, [circle])
		const replacement = ink.show(display, [circle])
		await expect(replaced).resolves.toBe(false)
		await expect(replacement).resolves.toBe(true)
		expect(fake.windows[0]?.destroy).toHaveBeenCalledOnce()
		expect(fake.windows[1]?.destroy).not.toHaveBeenCalled()
		loadFirst?.()
		await Promise.resolve()
		expect(fake.windows[0]?.showInactive).not.toHaveBeenCalled()
		expect(fake.windows[2]?.showInactive).toHaveBeenCalledOnce()
		screen.emit('display-metrics-changed', {}, display, ['bounds'])
		expect(fake.windows[2]?.destroy).toHaveBeenCalledOnce()
		expect(fake.windows[1]?.destroy).not.toHaveBeenCalled()
		fake.load.mockReturnValueOnce(new Promise(() => {}))
		const stalled = ink.show(display, [circle])
		await vi.advanceTimersByTimeAsync(3000)
		await expect(stalled).resolves.toBe(false)
		expect(fake.windows[3]?.destroy).toHaveBeenCalledOnce()
		ink.clear()
		expect(fake.windows[1]?.destroy).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('reports failure when loading fails or the drawing never becomes visible', async () => {
		const ink = new ControlInk()
		fake.load.mockRejectedValueOnce(new Error('Could not load'))
		await expect(ink.show(display, [circle])).resolves.toBe(false)
		expect(fake.windows[0]?.showInactive).not.toHaveBeenCalled()

		const hidden = ink.show(display, [circle])
		fake.windows[1]?.showInactive.mockImplementationOnce(() => {})
		await expect(hidden).resolves.toBe(false)
		expect(fake.windows[1]?.destroy).toHaveBeenCalledOnce()
	})

	it('does not show a loaded overlay once its request is stale', async () => {
		const ink = new ControlInk()
		const current = vi.fn(() => true)
		const drawing = ink.show(display, [circle], current)
		current.mockReturnValue(false)
		await expect(drawing).resolves.toBe(false)
		expect(fake.windows[0]?.showInactive).not.toHaveBeenCalled()
		expect(fake.windows[0]?.destroy).toHaveBeenCalledOnce()
	})

	it('ignores invalid geometry and treats an empty drawing as a clear', () => {
		const ink = new ControlInk()
		ink.show(display, [
			{ ...circle, x: Number.NaN },
			{ ...circle, radius: 1001 },
			{ kind: 'line', x: 5, y: 0, y2: 0 },
		])
		expect(fake.windows).toHaveLength(0)
		ink.show(display, [circle])
		ink.show(display, [])
		expect(fake.windows[0]?.destroy).toHaveBeenCalledOnce()
	})
})
