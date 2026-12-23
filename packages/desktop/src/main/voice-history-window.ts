import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	BrowserWindow,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	ipcMain,
	session,
} from 'electron'
import type { VoiceHistoryView } from '../shared/voice-history.js'
import type { VoiceHistory } from './voice-history.js'

/** Changes that come close together, as steps do, are read once. */
const TELL_AFTER_MS = 250

interface Options {
	/** The app page the window's page sits beside. */
	page: string
	history: VoiceHistory
	recall(): boolean
	/** Opens Settings where sending the history is turned on and off. */
	settings(): void
}

/** The window the Computer Use bar opens to read what was asked, answered and done. */
export class VoiceHistoryWindow {
	private window?: BrowserWindow
	private timer?: ReturnType<typeof setTimeout>
	private readonly url: string

	constructor(private readonly options: Options) {
		this.url = new URL('voice-history.html', options.page).href
		const handle = (name: string, act: () => unknown) =>
			ipcMain.handle(`voice-history:${name}`, async (event) => {
				if (!this.authorized(event)) return { problem: 'This window is not available.' }
				try {
					return { value: await act() }
				} catch (error) {
					return { problem: error instanceof Error ? error.message : 'This could not finish.' }
				}
			})
		handle(
			'read',
			(): VoiceHistoryView => ({
				sessions: options.history.list(),
				recall: options.recall(),
			}),
		)
		handle('clear', () => options.history.clear())
		ipcMain.on('voice-history:settings', (event) => {
			if (this.authorized(event)) options.settings()
		})
		options.history.onChange(() => this.changed())
	}

	open(): void {
		const current = this.window
		if (current && !current.isDestroyed()) {
			if (current.isMinimized()) current.restore()
			current.show()
			current.focus()
			return
		}
		const win = new BrowserWindow({
			width: 520,
			height: 640,
			minWidth: 360,
			minHeight: 320,
			show: false,
			title: 'Computer Use history',
			autoHideMenuBar: true,
			webPreferences: {
				session: session.fromPartition('computer-history'),
				preload: join(dirname(fileURLToPath(import.meta.url)), '../voice-history-preload.cjs'),
				contextIsolation: true,
				nodeIntegration: false,
				webSecurity: true,
				sandbox: true,
			},
		})
		this.window = win
		win.webContents.session.setPermissionRequestHandler((_contents, _permission, done) =>
			done(false),
		)
		win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		win.webContents.on('will-navigate', (event) => event.preventDefault())
		win.once('ready-to-show', () => win.show())
		win.once('closed', () => {
			if (this.window === win) this.window = undefined
		})
		void win.loadURL(this.url).catch(() => {
			if (!win.isDestroyed()) win.destroy()
		})
	}

	/** What the window shows has changed, the history itself or whether it is sent. */
	changed(): void {
		if (!this.window || this.window.isDestroyed() || this.timer) return
		this.timer = setTimeout(() => {
			this.timer = undefined
			if (this.window && !this.window.isDestroyed())
				this.window.webContents.send('voice-history:changed')
		}, TELL_AFTER_MS)
	}

	close(): void {
		clearTimeout(this.timer)
		this.timer = undefined
		if (this.window && !this.window.isDestroyed()) this.window.destroy()
		this.window = undefined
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
