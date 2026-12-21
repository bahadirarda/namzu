import { EventEmitter } from 'node:events'
import type { Display } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ windows: [] as TestWindow[], load: vi.fn(), run: vi.fn() }))

class TestWindow extends EventEmitter {
	webContents = Object.assign(new EventEmitter(), {
		setWindowOpenHandler: vi.fn(),
		executeJavaScript: (script: string) => fake.run(script),
	})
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
	constructor(readonly options: { focusable?: boolean }) {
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
const { LiveBoard } = await import('./live-board.js')

const display = { id: 4, bounds: { x: 0, y: 0, width: 800, height: 450 } } as Display
const picture = { width: 1600, height: 900 }
const label = (text: string, id?: string) =>
	({ kind: 'label', at: [10, 10], text, style: {}, ...(id ? { id } : {}) }) as const

beforeEach(() => {
	fake.windows.length = 0
	fake.load.mockReset().mockResolvedValue(undefined)
	fake.run.mockReset().mockResolvedValue(true)
	vi.useFakeTimers()
})
afterEach(() => {
	screen.removeAllListeners()
	vi.useRealTimers()
})

describe('the live board', () => {
	it('adds each drawing to one window that takes no input and stays', async () => {
		const board = new LiveBoard()
		expect(await board.draw(display, label('One'), picture)).toBe(true)
		expect(await board.draw(display, label('Two'), picture)).toBe(true)
		vi.advanceTimersByTime(600_000)
		expect(fake.windows).toHaveLength(1)
		const window = fake.windows[0] as TestWindow
		expect(window.isVisible()).toBe(true)
		expect(window.options.focusable).toBe(false)
		expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
		expect(window.setContentProtection).toHaveBeenCalledWith(true)
		expect(fake.run.mock.calls[0]?.[0]).toContain('id=\\"d1\\"')
		expect(fake.run.mock.calls[1]?.[0]).toContain('id=\\"d2\\"')
		board.clear()
		expect(window.isDestroyed()).toBe(true)
		expect(screen.listenerCount('display-removed')).toBe(0)
	})

	it('puts a drawing with a known name in the place of the earlier one', async () => {
		const board = new LiveBoard()
		await board.draw(display, label('One', 'title'), picture)
		await board.draw(display, label('Two', 'title'), picture)
		expect(fake.run.mock.calls[1]?.[0]).toContain('id=\\"d1\\"')
		expect(fake.run.mock.calls[1]?.[0]).toContain('Two')
	})

	it('drops the oldest drawing once there are too many', async () => {
		const board = new LiveBoard()
		for (let i = 0; i < 65; i++) await board.draw(display, label(`${i}`), picture)
		expect(fake.run.mock.calls[63]?.[0]).toContain('for(const d of [])')
		expect(fake.run.mock.calls[64]?.[0]).toContain('for(const d of ["d1"])')
	})

	it.each(['not current', 'outside', 'load failed', 'crashed', 'page failed', 'cleared meanwhile'])(
		'shows nothing and says so when it is %s',
		async (reason) => {
			const board = new LiveBoard()
			if (reason === 'load failed') fake.load.mockRejectedValue(new Error('no'))
			if (reason === 'crashed') fake.load.mockReturnValue(new Promise(() => {}))
			if (reason === 'page failed') fake.run.mockRejectedValue(new Error('no'))
			const place = reason === 'outside' ? { width: 5, height: 5 } : picture
			const shown = board.draw(display, label('One'), place, () => reason !== 'not current')
			if (reason === 'crashed') fake.windows[0]?.webContents.emit('render-process-gone')
			if (reason === 'cleared meanwhile') board.clear()
			expect(await shown).toBe(false)
			expect(fake.windows.every((w) => w.isDestroyed())).toBe(true)
			expect(screen.listenerCount('display-removed')).toBe(0)
		},
	)

	it('goes away with its display', async () => {
		const board = new LiveBoard()
		await board.draw(display, label('One'), picture)
		screen.emit('display-metrics-changed', {}, { id: 9 })
		expect(fake.windows[0]?.isDestroyed()).toBe(false)
		screen.emit('display-metrics-changed', {}, display)
		expect(fake.windows[0]?.isDestroyed()).toBe(true)
	})
})
