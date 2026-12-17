import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ windows: [] as TestWindow[], load: vi.fn() }))
class TestWindow extends EventEmitter {
	webContents = Object.assign(new EventEmitter(), {
		setWindowOpenHandler: vi.fn(),
		send: vi.fn(),
	})
	setAlwaysOnTop = vi.fn()
	setVisibleOnAllWorkspaces = vi.fn()
	setIgnoreMouseEvents = vi.fn()
	setContentProtection = vi.fn()
	getContentBounds = vi.fn(
		() => this.options as { x: number; y: number; width: number; height: number },
	)
	showInactive = vi.fn()
	hide = vi.fn()
	destroy = vi.fn()
	isDestroyed = vi.fn(() => false)
	constructor(readonly options: unknown) {
		super()
		fake.windows.push(this)
	}
	loadURL(url: string): Promise<void> {
		return fake.load(url)
	}
}
const screen = Object.assign(new EventEmitter(), {
	getAllDisplays: () => [
		{ id: 1, bounds: { x: -1000, y: -200, width: 1000, height: 800 } },
		{ id: 2, bounds: { x: 0, y: 0, width: 800, height: 600 } },
	],
})
vi.doMock('electron', () => ({
	BrowserWindow: TestWindow,
	screen,
}))
const { ControlPointer } = await import('./control-pointer.js')
const platform = process.platform
beforeEach(() => {
	Object.defineProperty(process, 'platform', {
		value: 'darwin',
		configurable: true,
	})
	vi.useFakeTimers()
	fake.windows.length = 0
	fake.load.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
	Object.defineProperty(process, 'platform', {
		value: platform,
		configurable: true,
	})
	vi.useRealTimers()
	vi.unstubAllGlobals()
	screen.removeAllListeners()
})

it('protects, reuses, positions inside the selected display and hides the pointer', async () => {
	const pointer = new ControlPointer()
	pointer.show({ x: -999, y: -199, kind: 'click' })
	const window = fake.windows[0]
	expect(window.options).toMatchObject({
		x: -1000,
		y: -200,
		width: 1000,
		height: 800,
		focusable: false,
		webPreferences: {
			nodeIntegration: false,
			sandbox: true,
			contextIsolation: true,
		},
	})
	expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
	expect(window.setContentProtection).toHaveBeenCalledWith(true)
	await Promise.resolve()
	expect(window.showInactive).toHaveBeenCalledOnce()
	expect(window.webContents.send).toHaveBeenCalledWith('control-pointer', 1, 1, 'click')
	pointer.show({ x: -900, y: -100, kind: 'move' })
	expect(fake.windows).toHaveLength(1)
	expect(window.webContents.send).toHaveBeenLastCalledWith('control-pointer', 100, 100, 'move')
	pointer.show({ x: 799, y: 599, kind: 'move' })
	expect(window.destroy).toHaveBeenCalledOnce()
	expect(fake.windows).toHaveLength(2)
	await Promise.resolve()
	expect(fake.windows[1].webContents.send).toHaveBeenCalledWith('control-pointer', 799, 599, 'move')
	vi.advanceTimersByTime(3000)
	expect(fake.windows[1].destroy).toHaveBeenCalledOnce()
})

it('counts visible time from renderer readiness even on a slow first load', async () => {
	let ready!: () => void
	fake.load.mockReturnValueOnce(
		new Promise<void>((resolve) => {
			ready = resolve
		}),
	)
	const pointer = new ControlPointer()
	pointer.show({ x: 44, y: 55, kind: 'click' })
	const window = fake.windows[0]
	vi.advanceTimersByTime(1600)
	expect(window.showInactive).not.toHaveBeenCalled()
	ready()
	await Promise.resolve()
	expect(window.webContents.send).toHaveBeenCalledWith('control-pointer', 44, 55, 'click')
	vi.advanceTimersByTime(2800)
	expect(window.destroy).not.toHaveBeenCalled()
	vi.advanceTimersByTime(200)
	expect(window.destroy).toHaveBeenCalledOnce()
})

it('preserves a confirmation received while loading even when followed by another move', async () => {
	const pointer = new ControlPointer()
	pointer.show({ x: 44, y: 55, kind: 'move' })
	pointer.show({ x: 44, y: 55, kind: 'control' })
	pointer.show({ x: 50, y: 60, kind: 'move' })
	await Promise.resolve()
	expect(fake.windows[0].webContents.send.mock.calls).toEqual([
		['control-pointer', 44, 55, 'move'],
		['control-pointer', 44, 55, 'control'],
		['control-pointer', 50, 60, 'move'],
	])
})

it('subtracts the actual menu bar offset from the delivered desktop point', async () => {
	const pointer = new ControlPointer()
	pointer.show({ x: 314, y: 154, kind: 'click' })
	const window = fake.windows[0]
	window.getContentBounds.mockReturnValue({
		x: 0,
		y: 33,
		width: 800,
		height: 600,
	})
	await Promise.resolve()
	expect(window.webContents.send).toHaveBeenCalledWith('control-pointer', 314, 121, 'click')
	pointer.clear()
})

it('does not show a late load after clear and rejects off-display coordinates', async () => {
	const pointer = new ControlPointer()
	pointer.show({ x: 900, y: 700, kind: 'move' })
	expect(fake.windows).toHaveLength(0)
	pointer.show({ x: 20, y: 20, kind: 'click' })
	pointer.clear()
	await Promise.resolve()
	expect(fake.windows[0].showInactive).not.toHaveBeenCalled()
})

it('destroys the layer when its display changes', () => {
	const pointer = new ControlPointer()
	pointer.show({ x: 20, y: 20, kind: 'move' })
	screen.emit('display-metrics-changed', {}, { id: 2 })
	expect(fake.windows[0].destroy).toHaveBeenCalledOnce()
})
