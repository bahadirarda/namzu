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
	showInactive = vi.fn()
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
		expect(svg).toContain('<circle cx="100" cy="80" r="16"/>')
		expect(svg).toContain('M 0 0 L 1000 800')
		expect(svg).toContain('M 200 300 L 800 300 M')
		expect(svg).toContain('<rect x="100" y="80" width="700" height="320"')
		expect(svg).toContain('&lt;/text&gt;&lt;script&gt;')
		expect(svg).not.toMatch(/<script|<image|<animate/u)
		await Promise.resolve()
		expect(window?.showInactive).toHaveBeenCalledOnce()
		await vi.advanceTimersByTimeAsync(5000)
		expect(window?.destroy).toHaveBeenCalledOnce()
		expect(screen.listenerCount('display-removed')).toBe(0)
	})

	it('dismisses stalled loads and replaces only the matching display overlay', async () => {
		const ink = new ControlInk()
		let loadFirst: (() => void) | undefined
		fake.load.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				loadFirst = resolve
			}),
		)
		ink.show(display, [circle])
		ink.show({ ...display, id: 5 }, [circle])
		ink.show(display, [circle])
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
		ink.show(display, [circle])
		await vi.advanceTimersByTimeAsync(3000)
		expect(fake.windows[3]?.destroy).toHaveBeenCalledOnce()
		ink.clear()
		expect(fake.windows[1]?.destroy).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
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
