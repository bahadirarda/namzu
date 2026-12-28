import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MINI_MAX_HEIGHT, MINI_WIDTH } from '../shared/mini-window.js'
import { MiniWindow, type MiniWindowOptions } from './mini-window.js'

/**
 * The mini window opens and closes by one key, comes back with the app as it was, fits its list,
 * and takes orders only from its own page.
 */

const fake = vi.hoisted(() => {
	const bounds = { x: 0, y: 0, width: 0, height: 0 }
	return {
		bounds,
		windows: [] as FakeWindow[],
		handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
		listeners: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
	}
})

interface FakeWindow {
	visible: boolean
	shape: unknown[]
	bounds: { x: number; y: number; width: number; height: number }
	webContents: { mainFrame: unknown }
	url: string
	emit(name: string): boolean
}

vi.mock('electron', async () => {
	const { EventEmitter } = await import('node:events')
	class BrowserWindow extends EventEmitter {
		visible = false
		bounds = { x: 0, y: 0, width: 0, height: 0 }
		url = ''
		private destroyed = false
		webContents = Object.assign(new EventEmitter(), {
			send: vi.fn(),
			setWindowOpenHandler: vi.fn(),
			session: { setPermissionRequestHandler: () => {} },
		})
		constructor() {
			super()
			fake.windows.push(this as unknown as FakeWindow)
		}
		setMenuBarVisibility() {}
		setAlwaysOnTop() {}
		setVisibleOnAllWorkspaces() {}
		setBounds(next: typeof this.bounds) {
			this.bounds = next
		}
		shape: unknown[] = []
		setShape(next: unknown[]) {
			this.shape = next
		}
		getBounds() {
			return this.bounds
		}
		showInactive() {
			this.visible = true
		}
		hide() {
			this.visible = false
		}
		isVisible() {
			return this.visible
		}
		async loadURL(url: string) {
			this.url = url
		}
		isDestroyed() {
			return this.destroyed
		}
		destroy() {
			this.destroyed = true
			this.emit('closed')
		}
	}
	const area = { x: 0, y: 0, width: 1440, height: 900 }
	return {
		BrowserWindow,
		ipcMain: {
			handle: (name: string, act: (event: unknown) => unknown) => fake.handlers.set(name, act),
			on: (name: string, act: (event: unknown) => void) => fake.listeners.set(name, act),
		},
		screen: {
			getPrimaryDisplay: () => ({ workArea: area }),
			getDisplayNearestPoint: () => ({ workArea: area }),
		},
		session: { fromPartition: () => ({}) },
	}
})

let folder: string
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'namzu-mini-'))
	fake.windows.length = 0
	fake.handlers.clear()
	fake.listeners.clear()
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

function mini(over: Partial<MiniWindowOptions> = {}) {
	const options: MiniWindowOptions = {
		page: 'file:///app/renderer/index.html',
		stateFile: join(folder, 'mini-window.json'),
		title: 'Mini',
		view: vi.fn(async () => ({
			items: [],
			palNames: [],
			palRunning: [],
			known: [],
			brand: null,
		})),
		respond: vi.fn(),
		answer: vi.fn(),
		send: vi.fn(),
		open: vi.fn(),
		refusal: (error) => (error instanceof RangeError ? error.message : undefined),
		onError: vi.fn(),
		quitting: () => false,
		...over,
	}
	return { window: new MiniWindow(options), options }
}

/** The window now made, once its page said it is ready. */
function shown(): FakeWindow {
	const window = fake.windows.at(-1) as FakeWindow
	window.emit('ready-to-show')
	return window
}
const own = (window: FakeWindow) => {
	const frame = { url: 'file:///app/renderer/mini.html' }
	window.webContents.mainFrame = frame
	return { sender: window.webContents, senderFrame: frame }
}

it('opens and closes by one key, and comes back with the app only as it was left', () => {
	const first = mini().window
	first.restore()
	expect(fake.windows).toHaveLength(0)
	first.toggle()
	const window = shown()
	expect([first.isOpen(), window.visible]).toEqual([true, true])
	first.close()

	const next = mini().window
	next.restore()
	const again = shown()
	expect(again.visible).toBe(true)
	next.toggle()
	expect([next.isOpen(), again.visible]).toEqual([false, false])
	next.close()

	const last = mini().window
	last.restore()
	expect(last.isOpen()).toBe(false)
})

it('stays away after the person closed it, but not after the app did', () => {
	let quitting = false
	const first = mini({ quitting: () => quitting }).window
	first.show()
	shown().emit('close')
	const second = mini({ quitting: () => quitting }).window
	second.restore()
	expect(second.isOpen()).toBe(false)

	second.show()
	quitting = true
	shown().emit('close')
	const third = mini().window
	third.restore()
	expect(third.isOpen()).toBe(true)
})

it('is as big as its list within its limits, growing up and left from its corner', () => {
	mini().window.show()
	const window = shown()
	const resize = (width: number, height: number) =>
		fake.listeners.get('mini:resize')?.(own(window), width, height)
	resize(384, 200)
	expect(window.bounds).toEqual({ x: 1040, y: 684, width: 384, height: 200 })
	resize(5000, 5000)
	expect([window.bounds.width, window.bounds.height]).toEqual([MINI_WIDTH, MINI_MAX_HEIGHT])
	expect(window.bounds.x + window.bounds.width).toBe(1424)
	expect(window.bounds.y + window.bounds.height).toBe(884)
	resize(Number.NaN, 100)
	expect(window.bounds.width).toBe(MINI_WIDTH)
})

it('leaves the clear part beside its button to what is beneath, where windows have shapes', () => {
	const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
	Object.defineProperty(process, 'platform', { value: 'win32' })
	try {
		mini().window.show()
		const window = shown()
		const resize = (width: number, height: number) =>
			fake.listeners.get('mini:resize')?.(own(window), width, height)
		resize(384, 200)
		expect(window.shape).toEqual([
			{ x: 0, y: 0, width: 384, height: 144 },
			{ x: 328, y: 144, width: 56, height: 56 },
		])
		// With nothing listed the window is the button alone, and takes its own shape back.
		resize(56, 56)
		expect(window.shape).toEqual([])
	} finally {
		Object.defineProperty(process, 'platform', platform)
	}
})

it('takes nothing from another window or another page', async () => {
	const { window: owner, options } = mini()
	owner.show()
	const window = shown()
	const stranger = { sender: {}, senderFrame: {} }
	const elsewhere = own(window)
	elsewhere.senderFrame.url = 'https://example.invalid/'
	for (const event of [stranger, elsewhere]) {
		for (const [name, args] of [
			['mini:respond', ['s', 'r', { outcome: 'approve' }]],
			['mini:answer', ['s', 'r', {}]],
			['mini:send', ['s', 'go']],
		] as const)
			expect(await fake.handlers.get(name)?.(event, ...args)).toHaveProperty('problem')
		fake.listeners.get('mini:open')?.(event, 's')
	}
	for (const act of [options.respond, options.answer, options.send, options.open])
		expect(act).not.toHaveBeenCalled()
})

it('passes an answer on, and says why one did not get through', async () => {
	const send = vi.fn(async (_id: string, text: string) => {
		if (text === 'refused') throw new RangeError('Wait for this reply to finish.')
		if (text === 'broken') throw new Error('socket 7 closed')
	})
	const { window: owner, options } = mini({ send })
	owner.show()
	const window = shown()
	const say = (text: unknown) => fake.handlers.get('mini:send')?.(own(window), 's', text)
	expect(await say('go on')).not.toHaveProperty('problem')
	expect(send).toHaveBeenCalledWith('s', 'go on')
	expect(await say('refused')).toEqual({ problem: 'Wait for this reply to finish.' })
	expect(options.onError).not.toHaveBeenCalled()
	// A failure that is not meant for the person is recorded, and its words are not shown.
	expect(await say('broken')).toEqual({
		problem: expect.not.stringContaining('socket'),
	})
	expect(options.onError).toHaveBeenCalledTimes(1)
	expect(await say('   ')).toHaveProperty('problem')
	expect(send).toHaveBeenCalledTimes(3)
})
