import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ windows: [] as TestWindow[], load: vi.fn() }))
class TestWindow extends EventEmitter {
	webContents = Object.assign(new EventEmitter(), {
		ipc: new EventEmitter(),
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
	isVisible = vi.fn(() => true)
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
	getPrimaryDisplay: () => ({ id: 1, bounds: { x: -1000, y: -200, width: 1000, height: 800 } }),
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
const flushPromises = async () => {
	for (let index = 0; index < 5; index++) await Promise.resolve()
}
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
		type: 'panel',
		enableLargerThanScreen: true,
		focusable: false,
		webPreferences: {
			nodeIntegration: false,
			sandbox: true,
			contextIsolation: true,
		},
	})
	expect(window.options).toMatchObject({
		transparent: true,
		backgroundColor: '#00000000',
	})
	expect(window.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
	expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
	expect(window.setContentProtection).toHaveBeenCalledWith(true)
	await flushPromises()
	expect(window.showInactive).toHaveBeenCalledOnce()
	expect(window.webContents.send).toHaveBeenCalledWith('control-pointer', 1, 1, 'click')
	pointer.show({ x: -900, y: -100, kind: 'move' })
	expect(fake.windows).toHaveLength(1)
	await flushPromises()
	expect(window.webContents.send).toHaveBeenLastCalledWith('control-pointer', 100, 100, 'move')
	pointer.show({ x: 799, y: 599, kind: 'move' })
	expect(window.destroy).toHaveBeenCalledOnce()
	expect(fake.windows).toHaveLength(2)
	await flushPromises()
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
	await flushPromises()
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
	await flushPromises()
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
	await flushPromises()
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
	screen.emit('display-metrics-changed', {}, { id: 2 }, ['workArea'])
	expect(fake.windows[0].destroy).not.toHaveBeenCalled()
	screen.emit('display-metrics-changed', {}, { id: 2 }, ['workArea', 'bounds'])
	expect(fake.windows[0].destroy).toHaveBeenCalledOnce()
})

it('warms the shared display and reuses its renderer for the Dock press receipt', async () => {
	const pointer = new ControlPointer()
	await expect(pointer.prepare(99)).resolves.toBe(false)
	await expect(pointer.prepare(2)).resolves.toBe(true)
	const window = fake.windows[0]
	const preview = pointer.preview({ x: 350, y: 580, kind: 'move' })
	await flushPromises()
	const [, nonce] = window.webContents.send.mock.calls[0]
	screen.emit('display-metrics-changed', {}, { id: 2 }, ['workArea'])
	window.webContents.ipc.emit(
		'control-pointer-preview-painted',
		{ sender: window.webContents },
		nonce,
		true,
	)
	await expect(preview).resolves.toBe(true)
	vi.advanceTimersByTime(600)
	pointer.show({ x: 350, y: 580, kind: 'control' })
	await flushPromises()
	expect(fake.windows).toHaveLength(1)
	expect(window.webContents.send).toHaveBeenLastCalledWith('control-pointer', 350, 580, 'control')
	vi.advanceTimersByTime(2400)
	expect(window.destroy).not.toHaveBeenCalled()
	vi.advanceTimersByTime(600)
	expect(window.destroy).toHaveBeenCalledOnce()
})

it('reuses a hidden live cursor between apps and waits for a fresh arrival before each press', async () => {
	const pointer = new ControlPointer()
	await pointer.prepare(2)
	const window = fake.windows[0]
	const receipt = (nonce: string) =>
		window.webContents.ipc.emit(
			'control-pointer-preview-painted',
			{ sender: window.webContents },
			nonce,
			true,
		)
	const dock = pointer.preview({ x: 350, y: 580, kind: 'move' })
	await flushPromises()
	const [, first] = window.webContents.send.mock.calls[0]
	receipt(first)
	await expect(dock).resolves.toBe(true)
	pointer.show({ x: 350, y: 580, kind: 'control' }, true)
	vi.advanceTimersByTime(6000)
	expect(window.hide).toHaveBeenCalledOnce()
	expect(window.destroy).not.toHaveBeenCalled()
	pointer.clear('live')
	await pointer.prepare(2)
	expect(window.webContents.send).toHaveBeenCalledTimes(2)
	const toolbar = pointer.preview({ x: 42, y: 72, kind: 'move' })
	await flushPromises()
	expect(fake.windows).toHaveLength(1)
	const [, second] = window.webContents.send.mock.calls[2]
	expect(second).not.toBe(first)
	receipt(first)
	receipt(second)
	await expect(toolbar).resolves.toBe(true)
	pointer.show({ x: 42, y: 72, kind: 'click' }, true)
	const following = pointer.preview({ x: 52, y: 172, kind: 'move' })
	await flushPromises()
	expect(window.webContents.send.mock.calls.slice(-2)).toEqual([
		['control-pointer', 42, 72, 'click'],
		['control-pointer-preview', expect.any(String), 52, 172],
	])
	pointer.clear('live')
	await expect(following).resolves.toBe(false)
	expect(window.destroy).toHaveBeenCalledOnce()
})

it('releases the hidden live renderer on stop and never retains an unconfirmed move', async () => {
	const pointer = new ControlPointer()
	pointer.show({ x: 240, y: 120, kind: 'control' }, true)
	await flushPromises()
	vi.advanceTimersByTime(3000)
	pointer.clear()
	expect(fake.windows[0].destroy).toHaveBeenCalledOnce()
	pointer.show({ x: 50, y: 120, kind: 'move' }, true)
	await flushPromises()
	pointer.clear('live')
	expect(fake.windows[1].destroy).toHaveBeenCalledOnce()
	expect(vi.getTimerCount()).toBe(0)
})

it.each(['hidden', 'crashed', 'removed'])('rejects the receipt from a %s layer', async (reason) => {
	const pointer = new ControlPointer()
	const preview = pointer.preview({ x: 350, y: 580, kind: 'move' })
	await flushPromises()
	const window = fake.windows[0]
	const [, nonce] = window.webContents.send.mock.calls[0]
	if (reason === 'hidden') window.isVisible.mockReturnValue(false)
	if (reason === 'crashed') window.webContents.emit('render-process-gone')
	if (reason === 'removed') screen.emit('display-removed', {}, { id: 2 })
	window.webContents.ipc.emit(
		'control-pointer-preview-painted',
		{ sender: window.webContents },
		nonce,
		true,
	)
	await expect(preview).resolves.toBe(false)
	expect(window.destroy).toHaveBeenCalledOnce()
})

it('prepares a hidden primary-display renderer without drawing a cursor', async () => {
	const pointer = new ControlPointer()
	await expect(pointer.prepare()).resolves.toBe(true)
	const window = fake.windows[0]
	expect(window.options).toMatchObject({ x: -1000, y: -200, show: false, transparent: true })
	expect(window.showInactive).not.toHaveBeenCalled()
	expect(window.webContents.send).not.toHaveBeenCalled()
	vi.advanceTimersByTime(3000)
	expect(window.destroy).toHaveBeenCalledOnce()
})

it('bounds a prepare that never finishes loading and destroys its hidden layer', async () => {
	fake.load.mockReturnValueOnce(new Promise<void>(() => {}))
	const pointer = new ControlPointer()
	const prepared = pointer.prepare()
	const window = fake.windows[0]
	vi.advanceTimersByTime(4000)
	await expect(prepared).resolves.toBe(false)
	expect(window.destroy).toHaveBeenCalledOnce()
})

it('resolves a preview only for the matching per-window painted acknowledgement', async () => {
	const pointer = new ControlPointer()
	await pointer.prepare()
	const window = fake.windows[0]
	const preview = pointer.preview({ x: -960, y: -150, kind: 'move' })
	await flushPromises()
	expect(window.showInactive).toHaveBeenCalledOnce()
	const [channel, nonce, x, y] = window.webContents.send.mock.calls[0] ?? []
	expect([channel, x, y]).toEqual(['control-pointer-preview', 40, 50])
	let resolved = false
	void preview.then((painted) => {
		resolved = painted
	})
	window.webContents.ipc.emit(
		'control-pointer-preview-painted',
		{
			sender: { id: 'other' },
		},
		nonce,
		true,
	)
	await Promise.resolve()
	expect(resolved).toBe(false)
	window.webContents.ipc.emit(
		'control-pointer-preview-painted',
		{ sender: window.webContents },
		'stale',
		true,
	)
	await Promise.resolve()
	expect(resolved).toBe(false)
	window.webContents.ipc.emit(
		'control-pointer-preview-painted',
		{ sender: window.webContents },
		nonce,
		true,
	)
	await expect(preview).resolves.toBe(true)
	vi.advanceTimersByTime(3000)
	expect(window.destroy).toHaveBeenCalledOnce()
})

it('resolves false when a preview is replaced, cleared or times out', async () => {
	const replaced = new ControlPointer()
	await replaced.prepare()
	const first = replaced.preview({ x: 40, y: 50, kind: 'move' })
	const second = replaced.preview({ x: 50, y: 60, kind: 'move' })
	await expect(first).resolves.toBe(false)
	replaced.clear()
	await expect(second).resolves.toBe(false)

	const timed = new ControlPointer()
	await timed.prepare()
	const pending = timed.preview({ x: 40, y: 50, kind: 'move' })
	vi.advanceTimersByTime(900)
	await expect(pending).resolves.toBe(false)
	expect(fake.windows.at(-1)?.destroy).toHaveBeenCalledOnce()
})

it('rejects offscreen previews and reports failed renderer loads', async () => {
	const pointer = new ControlPointer()
	await pointer.prepare()
	await expect(pointer.preview({ x: 4000, y: 4000, kind: 'move' })).resolves.toBe(false)
	vi.advanceTimersByTime(3000)
	expect(fake.windows[0].destroy).toHaveBeenCalledOnce()

	const failed = new ControlPointer()
	fake.load.mockRejectedValueOnce(new Error('load failed'))
	await expect(failed.prepare()).resolves.toBe(false)
	const window = fake.windows.at(-1)
	expect(window?.destroy).toHaveBeenCalledOnce()
})

it('does not strand a pending preview when an offscreen target replaces it', async () => {
	const pointer = new ControlPointer()
	const pending = pointer.preview({ x: 400, y: 500, kind: 'move' })
	await flushPromises()
	pointer.show({ x: 2400, y: 500, kind: 'move' })
	await expect(pending).resolves.toBe(false)
	expect(fake.windows[0].destroy).toHaveBeenCalledOnce()
	expect(vi.getTimerCount()).toBe(0)
})

it('stops the preview and releases the surface if renderer delivery fails', async () => {
	const pointer = new ControlPointer()
	await pointer.prepare()
	const window = fake.windows[0]
	window.webContents.send.mockImplementationOnce(() => {
		throw new Error('renderer exited')
	})
	await expect(pointer.preview({ x: -800, y: -100, kind: 'move' })).resolves.toBe(false)
	expect(window.destroy).toHaveBeenCalledOnce()
})
