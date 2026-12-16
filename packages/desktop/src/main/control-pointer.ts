import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, screen } from 'electron'
import { markProtectedByDefault } from './recording/protection.js'

const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
html,body{margin:0;background:transparent;overflow:hidden;pointer-events:none}#pointer{position:absolute;left:0;top:0;opacity:0;will-change:transform}#pointer.visible{opacity:1;transition:transform 120ms ease-out}#mark{position:absolute;left:-12px;top:-12px;width:24px;height:24px}#ripple{position:absolute;inset:2px;border:1px solid #b9edff;border-radius:50%;opacity:0}.click #ripple{animation:ripple 400ms ease-out}@keyframes ripple{from{opacity:.8;transform:scale(.35)}to{opacity:0;transform:scale(1.8)}}@media(prefers-reduced-motion:reduce){#pointer.visible{transition:none}.click #ripple{animation:none}}
</style><div id="pointer"><div id="mark"><div id="ripple"></div><svg width="24" height="24" viewBox="0 0 24 24"><defs><radialGradient id="g" cx="35%" cy="25%"><stop stop-color="#f4fdff"/><stop offset="1" stop-color="#56bdf2"/></radialGradient></defs><circle cx="12" cy="12" r="5" fill="url(#g)" stroke="white"/></svg></div></div>`
type Point = { x: number; y: number; kind: 'move' | 'click' | 'drag' | 'scroll' | 'control' }

/** A protected, click-through visual indication of an actual computer action. */
export class ControlPointer {
	private window?: BrowserWindow
	private displayId?: number
	private ready = false
	private timer?: ReturnType<typeof setTimeout>
	private pending?: Point

	show(point: Point): void {
		if (process.platform !== 'darwin' || !Number.isFinite(point.x) || !Number.isFinite(point.y))
			return
		if (!['move', 'click', 'drag', 'scroll', 'control'].includes(point.kind)) return
		const display = screen
			.getAllDisplays()
			.find(
				({ bounds: b }) =>
					point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height,
			)
		if (!display) return
		const b = display.bounds
		if (this.window && this.displayId !== display.id) this.clear()
		clearTimeout(this.timer)
		try {
			let window = this.window
			if (!window || window.isDestroyed()) {
				window = new BrowserWindow({
					...b,
					show: false,
					frame: false,
					transparent: true,
					backgroundColor: '#00000000',
					focusable: false,
					resizable: false,
					movable: false,
					minimizable: false,
					maximizable: false,
					fullscreenable: false,
					skipTaskbar: true,
					hasShadow: false,
					webPreferences: {
						preload: join(
							dirname(fileURLToPath(import.meta.url)),
							'../control-pointer-preload.cjs',
						),
						contextIsolation: true,
						nodeIntegration: false,
						sandbox: true,
						webSecurity: true,
					},
				})
				this.window = window
				this.displayId = display.id
				this.ready = false
				window.setAlwaysOnTop(true, 'screen-saver')
				window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
				window.setIgnoreMouseEvents(true)
				window.setContentProtection(true)
				markProtectedByDefault(window)
				window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
				window.webContents.on('will-navigate', (event) => event.preventDefault())
				const created = window
				window.once('closed', () => {
					if (this.window === created) this.clear()
				})
				screen.on('display-removed', this.onDisplayChange)
				screen.on('display-metrics-changed', this.onDisplayChange)
				void window
					.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
					.then(() => {
						if (this.window !== created || created.isDestroyed()) return
						this.ready = true
						this.paint()
					})
					.catch(() => {
						if (this.window === created) this.clear()
					})
			}
			this.pending = point
			this.paint()
			this.timer = setTimeout(() => this.clear(), 1000)
			this.timer.unref?.()
		} catch {
			this.clear()
		}
	}

	private paint(): void {
		if (!this.ready || !this.window || this.window.isDestroyed() || !this.pending) return
		this.window.showInactive()
		// macOS can move a borderless window below the menu bar when it appears.
		// Use the actual content origin, including on displays with a negative origin.
		const bounds = this.window.getContentBounds()
		const x = this.pending.x - bounds.x
		const y = this.pending.y - bounds.y
		if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) {
			this.clear()
			return
		}
		this.window.webContents.send('control-pointer', x, y, this.pending.kind)
	}
	private onDisplayChange = (_event: unknown, display: { id: number }): void => {
		if (display.id === this.displayId) this.clear()
	}
	clear(): void {
		clearTimeout(this.timer)
		this.pending = undefined
		const window = this.window
		this.window = undefined
		this.displayId = undefined
		this.ready = false
		screen.removeListener('display-removed', this.onDisplayChange)
		screen.removeListener('display-metrics-changed', this.onDisplayChange)
		if (window && !window.isDestroyed()) window.destroy()
	}
}
