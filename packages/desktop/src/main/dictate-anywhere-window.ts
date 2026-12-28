/**
 * The pill of dictation into any app: a small window at the bottom of the screen with the pointer that
 * never takes the keyboard. Nothing of it is shown while nothing is under way. Its page holds the
 * microphone only while a take listens.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, type IpcMainEvent, ipcMain, screen, session } from 'electron'
import {
	DICTATE_NOTE,
	DICTATE_PILL,
	type DictateCaptureFailure,
	type DictatePillView,
} from '../shared/dictate-anywhere.js'
import { answerMediaRequest, decideMediaCheck } from './media-permissions.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

/** How far the pill stands above the bottom of the work area. */
const ABOVE_BOTTOM = 16
const FAILURES: readonly DictateCaptureFailure[] = ['denied', 'missing', 'busy', 'unavailable']

interface Options {
	/** The app page the pill's page sits beside. */
	page: string
	/** Whether a take is listening now: only then is the microphone given to the page. */
	listening(): boolean
	/** Whether the system lets the app record, asking the person where it has not. */
	askMicrophone(): boolean | Promise<boolean>
	/** A take's microphone is open. */
	opened(take: unknown): void
	audio(take: unknown, samples: unknown): void
	/** The page has sent all of a take's sound. */
	ended(take: unknown): void
	failed(take: unknown, kind: DictateCaptureFailure): void
	/** The page's process is gone: nothing more comes from it. */
	gone(): void
	settings(): void
	/** For a test: the display's work area in place of the one under the pointer. */
	workArea?(): { x: number; y: number; width: number; height: number }
}

/** Where a pill of this size stands: centred, just above the bottom of the work area. */
export function pillBounds(
	area: { x: number; y: number; width: number; height: number },
	size: { width: number; height: number },
) {
	return {
		x: Math.round(area.x + (area.width - size.width) / 2),
		y: Math.round(area.y + area.height - size.height - ABOVE_BOTTOM),
		width: size.width,
		height: size.height,
	}
}

export class DictatePill {
	private window?: BrowserWindow
	private view: DictatePillView = { state: 'idle' }
	/** The display's work area as the take began: the pill does not move while it is up. */
	private area?: { x: number; y: number; width: number; height: number }
	private readonly url: string

	constructor(private readonly options: Options) {
		this.url = new URL('dictate-anywhere.html', options.page).href
		ipcMain.handle('dictate-anywhere:ready', (event) =>
			this.authorized(event) ? this.view : ({ state: 'idle' } satisfies DictatePillView),
		)
		ipcMain.on('dictate-anywhere:listening', (event, take: unknown) => {
			if (this.authorized(event)) options.opened(take)
		})
		ipcMain.on('dictate-anywhere:audio', (event, take: unknown, samples: unknown) => {
			if (this.authorized(event)) options.audio(take, samples)
		})
		ipcMain.on('dictate-anywhere:ended', (event, take: unknown) => {
			if (this.authorized(event)) options.ended(take)
		})
		ipcMain.on('dictate-anywhere:failed', (event, take: unknown, kind: unknown) => {
			const failure = FAILURES.find((value) => value === kind)
			if (this.authorized(event) && failure) options.failed(take, failure)
		})
		ipcMain.on('dictate-anywhere:settings', (event) => {
			if (this.authorized(event) && this.view.state === 'note' && this.view.settings)
				options.settings()
		})
		ipcMain.on('dictate-anywhere:width', (event, width: unknown) => {
			if (!this.authorized(event) || this.view.state !== 'note') return
			if (typeof width !== 'number' || !Number.isFinite(width)) return
			this.place({
				width: Math.max(DICTATE_NOTE.height, Math.min(DICTATE_NOTE.width, Math.ceil(width))),
				height: DICTATE_NOTE.height,
			})
		})
	}

	show(view: DictatePillView): void {
		this.view = view
		if (view.state === 'idle') {
			this.area = undefined
			const window = this.window
			if (window && !window.isDestroyed()) {
				// The page closes its microphone as it hears this.
				window.webContents.send('dictate-anywhere:view', view)
				window.hide()
			}
			return
		}
		const window = this.open()
		this.area ??= this.options.workArea?.() ?? currentWorkArea()
		this.place(view.state === 'note' ? DICTATE_NOTE : DICTATE_PILL)
		window.webContents.send('dictate-anywhere:view', view)
		window.showInactive()
	}

	/** The page plays the sound of a take that ended. A pill that is hidden plays it all the same. */
	endSound(): void {
		const window = this.window
		if (window && !window.isDestroyed()) window.webContents.send('dictate-anywhere:end-sound')
	}

	destroy(): void {
		const window = this.window
		this.window = undefined
		this.view = { state: 'idle' }
		if (window && !window.isDestroyed()) window.destroy()
	}

	private place(size: { width: number; height: number }): void {
		const window = this.window
		if (window && !window.isDestroyed() && this.area)
			window.setBounds(pillBounds(this.area, size), false)
	}

	private open(): BrowserWindow {
		if (this.window && !this.window.isDestroyed()) return this.window
		const partition = session.fromPartition('dictate-anywhere')
		const darwin = process.platform === 'darwin'
		const window = new BrowserWindow({
			...DICTATE_PILL,
			...(darwin
				? {
						type: 'panel' as const,
						acceptFirstMouse: true,
						hiddenInMissionControl: true,
					}
				: {}),
			// The keyboard stays where the person is writing.
			focusable: false,
			frame: false,
			transparent: true,
			hasShadow: false,
			resizable: false,
			movable: false,
			minimizable: false,
			maximizable: false,
			fullscreenable: false,
			skipTaskbar: true,
			alwaysOnTop: true,
			show: false,
			title: 'Dictation',
			webPreferences: {
				session: partition,
				preload: join(dirname(fileURLToPath(import.meta.url)), '../dictate-anywhere-preload.cjs'),
				contextIsolation: true,
				nodeIntegration: false,
				webSecurity: true,
				sandbox: true,
				// The window is never focused; its timers and audio run all the same.
				backgroundThrottling: false,
			},
		})
		this.window = window
		window.setAlwaysOnTop(true, 'screen-saver')
		showOnEveryDesktop(window)
		const media = {
			page: () => this.url,
			isOwnWindow: (contents: unknown) => !window.isDestroyed() && contents === window.webContents,
			listening: () => this.options.listening(),
			system: () => this.options.askMicrophone(),
		}
		partition.setPermissionRequestHandler((contents, permission, reply, details) => {
			if (permission !== 'media') return reply(false)
			answerMediaRequest(media, contents, permission, details, reply)
		})
		partition.setPermissionCheckHandler(
			(contents, permission, _origin, details) =>
				permission === 'media' && decideMediaCheck(media, contents, permission, details),
		)
		window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		window.webContents.on('will-navigate', (event) => event.preventDefault())
		window.once('closed', () => {
			if (this.window === window) this.window = undefined
		})
		// A dead page hears nothing: it is thrown away, and the next thing shown gets a new one.
		window.webContents.once('render-process-gone', () => {
			if (this.window !== window) return
			this.destroy()
			this.options.gone()
		})
		// The page asks for the view once it has loaded.
		void window.loadURL(this.url).catch(() => {})
		return window
	}

	private authorized(event: IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
		const window = this.window
		return (
			!!window &&
			!window.isDestroyed() &&
			event.sender === window.webContents &&
			event.senderFrame === window.webContents.mainFrame &&
			event.senderFrame?.url === this.url
		)
	}
}

function currentWorkArea() {
	return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
}
