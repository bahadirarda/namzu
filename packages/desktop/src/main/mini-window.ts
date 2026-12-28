import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	BrowserWindow,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	ipcMain,
	screen,
	session,
} from 'electron'
import { MINI_MAX_HEIGHT, MINI_WIDTH, type MiniView } from '../shared/mini-window.js'
import type { PermissionResponse } from '../shared/protocol.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

/** Changes that come close together, as a streaming reply does, are read once. */
const TELL_AFTER_MS = 200
/** Where it first stands: this far from the bottom right corner of the screen's free area. */
const MARGIN = 16
/** The content with nothing listed, and the least the window is. */
const MIN_SIZE = 56
const MAX_TEXT = 50_000

export interface MiniWindowOptions {
	/** The app page the window's page sits beside. */
	page: string
	/** Where it stood and whether it was up, for the next start. */
	stateFile: string
	title: string
	view(dismissed: ReadonlyMap<string, string>): Promise<MiniView> | MiniView
	respond(sessionId: string, requestId: string, response: PermissionResponse): unknown
	answer(sessionId: string, requestId: string, response: unknown): unknown
	send(sessionId: string, text: string): unknown
	open(sessionId: string): void
	/** The words of a refusal meant for the person; undefined for any other failure. */
	refusal(error: unknown): string | undefined
	onError(error: unknown): void
	/** The app is closing, so a window that goes is not the person putting it away. */
	quitting(): boolean
}

interface Saved {
	open: boolean
	/** The bottom right corner, which stays put as the list grows. */
	corner?: { right: number; bottom: number }
}

function readSaved(file: string): Saved {
	try {
		const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<Saved>
		const { corner } = value
		return {
			open: value.open === true,
			...(corner && Number.isFinite(corner.right) && Number.isFinite(corner.bottom)
				? { corner: { right: corner.right, bottom: corner.bottom } }
				: {}),
		}
	} catch {
		return { open: false }
	}
}

/**
 * The mini window: a small list over whatever is open of what needs the person, what failed, what is
 * new and what is working, where a request is answered on the same card as in the conversation. It
 * never takes the keyboard by appearing.
 */
export class MiniWindow {
	private window?: BrowserWindow
	private timer?: ReturnType<typeof setTimeout>
	private saved: Saved
	private size = { width: MIN_SIZE, height: MIN_SIZE }
	private ready = false
	private wanted = false
	private readonly dismissed = new Map<string, string>()
	private readonly url: string

	constructor(private readonly options: MiniWindowOptions) {
		this.url = new URL('mini.html', options.page).href
		this.saved = readSaved(options.stateFile)
		const handle = (name: string, act: (...args: unknown[]) => unknown, changes = true) =>
			ipcMain.handle(`mini:${name}`, async (event, ...args: unknown[]) => {
				if (!this.authorized(event)) return { problem: 'This window is not available.' }
				try {
					return { value: await act(...args) }
				} catch (error) {
					const said = options.refusal(error)
					if (!said) options.onError(error)
					return { problem: said ?? 'This didn’t get through. Open the conversation to try there.' }
				} finally {
					if (changes) this.changed()
				}
			})
		const on = (name: string, act: (...args: unknown[]) => void) =>
			ipcMain.on(`mini:${name}`, (event, ...args: unknown[]) => {
				if (this.authorized(event)) act(...args)
			})
		const id = (value: unknown): string => {
			if (typeof value !== 'string' || !value || value.length > 400)
				throw new Error('Invalid conversation or request.')
			return value
		}
		handle('read', () => options.view(this.dismissed), false)
		handle('respond', (sessionId, requestId, response) => {
			if (!response || typeof response !== 'object') throw new Error('Invalid answer.')
			return options.respond(id(sessionId), id(requestId), response as PermissionResponse)
		})
		handle('answer', (sessionId, requestId, response) =>
			options.answer(id(sessionId), id(requestId), response),
		)
		handle('send', (sessionId, text) => {
			if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT)
				throw new Error('Invalid message.')
			return options.send(id(sessionId), text)
		})
		on('open', (sessionId) => {
			if (typeof sessionId === 'string' && sessionId) options.open(sessionId)
		})
		on('dismiss', (sessionId, key) => {
			if (typeof sessionId !== 'string' || typeof key !== 'string') return
			this.dismissed.set(sessionId, key)
			this.changed()
		})
		on('resize', (width, height) => {
			if (typeof width !== 'number' || typeof height !== 'number') return
			if (!Number.isFinite(width) || !Number.isFinite(height)) return
			this.size = {
				width: Math.round(Math.min(MINI_WIDTH, Math.max(MIN_SIZE, width))),
				height: Math.round(Math.min(MINI_MAX_HEIGHT, Math.max(MIN_SIZE, height))),
			}
			this.place()
			this.reveal()
		})
	}

	/** Whether the person has it up. */
	isOpen(): boolean {
		return this.wanted
	}

	toggle(): void {
		if (this.wanted) this.hide()
		else this.show()
	}

	/** What was up when the app last closed comes back. */
	restore(): void {
		if (this.saved.open) this.show()
	}

	show(): void {
		this.wanted = true
		this.keep({ open: true })
		if (this.window && !this.window.isDestroyed()) {
			this.changed()
			this.reveal()
			return
		}
		this.create()
	}

	hide(): void {
		this.wanted = false
		this.keep({ open: false })
		if (this.window && !this.window.isDestroyed()) this.window.hide()
	}

	/** Something the list is read from has changed. */
	changed(): void {
		if (!this.wanted || !this.window || this.window.isDestroyed() || this.timer) return
		this.timer = setTimeout(() => {
			this.timer = undefined
			const window = this.window
			if (window && !window.isDestroyed()) window.webContents.send('mini:changed')
		}, TELL_AFTER_MS)
	}

	/** Takes the window away without forgetting that it was up: the app is closing. */
	close(): void {
		clearTimeout(this.timer)
		this.timer = undefined
		const window = this.window
		this.window = undefined
		this.ready = false
		this.wanted = false
		if (window && !window.isDestroyed()) window.destroy()
	}

	private keep(change: Partial<Saved>): void {
		const next = { ...this.saved, ...change }
		if (JSON.stringify(next) === JSON.stringify(this.saved)) return
		this.saved = next
		try {
			writeFileSync(this.options.stateFile, JSON.stringify(next), { mode: 0o600 })
		} catch (error) {
			this.options.onError(error)
		}
	}

	/** Shown without the keyboard, once its page has said how big it is. */
	private reveal(): void {
		const window = this.window
		if (!this.wanted || !this.ready || !window || window.isDestroyed() || window.isVisible()) return
		window.showInactive()
	}

	/** Grows up and to the left of its corner, and stays on a screen. */
	private place(): void {
		const window = this.window
		if (!window || window.isDestroyed()) return
		const { width, height } = this.size
		const primary = screen.getPrimaryDisplay().workArea
		const corner = this.saved.corner ?? {
			right: primary.x + primary.width - MARGIN,
			bottom: primary.y + primary.height - MARGIN,
		}
		const area = screen.getDisplayNearestPoint({
			x: Math.round(corner.right - 1),
			y: Math.round(corner.bottom - 1),
		}).workArea
		const fit = (value: number, low: number, high: number) =>
			Math.round(Math.max(low, Math.min(high, value)))
		window.setBounds({
			x: fit(corner.right - width, area.x, area.x + area.width - width),
			y: fit(corner.bottom - height, area.y, area.y + area.height - height),
			width,
			height,
		})
		this.shape(window)
	}

	/**
	 * With cards shown the window is as wide as they are, while the button under them stands alone
	 * at the right: the clear part beside it is cut out, so it takes no click meant for what is
	 * beneath. A Mac lets such a click through by itself and has no window shapes.
	 */
	private shape(window: BrowserWindow): void {
		if (process.platform === 'darwin') return
		const { width, height } = this.size
		window.setShape(
			height > MIN_SIZE
				? [
						{ x: 0, y: 0, width, height: height - MIN_SIZE },
						{ x: width - MIN_SIZE, y: height - MIN_SIZE, width: MIN_SIZE, height: MIN_SIZE },
					]
				: // Nothing listed: the whole window is the button.
					[],
		)
	}

	private create(): void {
		this.ready = false
		const win = new BrowserWindow({
			width: this.size.width,
			height: this.size.height,
			...(process.platform === 'darwin'
				? { type: 'panel' as const, acceptFirstMouse: true, hiddenInMissionControl: true }
				: {}),
			frame: false,
			transparent: true,
			hasShadow: false,
			resizable: false,
			minimizable: false,
			maximizable: false,
			fullscreenable: false,
			skipTaskbar: true,
			alwaysOnTop: true,
			show: false,
			title: this.options.title,
			webPreferences: {
				session: session.fromPartition('mini-window'),
				preload: join(dirname(fileURLToPath(import.meta.url)), '../mini-preload.cjs'),
				contextIsolation: true,
				nodeIntegration: false,
				webSecurity: true,
				sandbox: true,
			},
		})
		this.window = win
		win.setMenuBarVisibility(false)
		if (process.platform === 'darwin') win.setAlwaysOnTop(true, 'floating')
		if (process.platform !== 'win32') showOnEveryDesktop(win)
		win.webContents.session.setPermissionRequestHandler((_contents, _permission, done) =>
			done(false),
		)
		win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		win.webContents.on('will-navigate', (event) => event.preventDefault())
		// Where the person dragged it is where it stays.
		win.on('moved', () => {
			if (this.window !== win || !win.isVisible()) return
			const bounds = win.getBounds()
			this.keep({ corner: { right: bounds.x + bounds.width, bottom: bounds.y + bounds.height } })
		})
		win.once('ready-to-show', () => {
			if (this.window !== win) return
			this.ready = true
			this.place()
			this.reveal()
		})
		// Closed by the person's own keys: it stays away until asked for again.
		win.on('close', () => {
			if (this.window === win && !this.options.quitting()) this.keep({ open: false })
		})
		win.once('closed', () => {
			if (this.window !== win) return
			this.window = undefined
			this.ready = false
			this.wanted = false
		})
		// A page that is gone is made again at the next call.
		win.webContents.on('render-process-gone', () => {
			if (this.window === win) win.destroy()
		})
		void win.loadURL(this.url).catch((error) => {
			this.options.onError(error)
			if (!win.isDestroyed()) win.destroy()
		})
	}

	private authorized(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
		return (
			!!this.window &&
			!this.window.isDestroyed() &&
			event.sender === this.window.webContents &&
			event.senderFrame === event.sender.mainFrame &&
			event.senderFrame?.url === this.url
		)
	}
}
