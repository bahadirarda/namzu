import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, screen } from 'electron'
import { markProtectedByDefault } from './recording/protection.js'

// The outer element is the action's hotspot. Scale, tilt and edge flips
// belong to the glyph so they cannot shift the click ring.
const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;background:transparent;overflow:hidden;pointer-events:none;user-select:none}
#pointer{position:absolute;left:0;top:0;opacity:0;will-change:transform;transition:opacity 140ms ease-out}
#pointer.visible{opacity:1;transition:opacity 70ms ease-out,transform var(--travel,0ms) cubic-bezier(.2,.76,.25,1)}
#mark,#arrow{position:absolute;width:22px;height:22px;transform-origin:3px 3px}
#mark{left:-3px;top:-3px;filter:drop-shadow(0 1px 1.7px #0008)}
#ripple{position:absolute;top:-8px;left:-8px;width:16px;height:16px;border-radius:50%;box-sizing:border-box;border:1px solid #fff;box-shadow:0 0 2px #1118;opacity:0}
@media(prefers-reduced-motion:reduce){#pointer,#pointer.visible{transition:none}}
</style>
<div id="pointer" aria-hidden="true"><div id="ripple"></div><div id="mark">
<svg id="arrow" viewBox="0 0 22 22">
<path d="M2.3 5.75C1.5 3.38 3.66 1.47 5.94 2.36L18.02 7.15C20.62 8.18 20.36 11.69 17.71 12.35L14.27 13.22Q12.98 13.55 12.61 14.87L11.82 17.67C11.04 20.54 7.41 20.61 6.48 17.82Z"
 fill="#080809" stroke="#fff" stroke-width="1.45" stroke-linejoin="round"/>
</svg></div></div>`
const VISIBLE_MS = 2300
const LOAD_TIMEOUT_MS = 4000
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
						backgroundThrottling: false,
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
			if (!this.ready) this.expire(LOAD_TIMEOUT_MS)
		} catch {
			this.clear()
		}
	}

	private expire(ms: number): void {
		clearTimeout(this.timer)
		this.timer = setTimeout(() => this.clear(), ms)
		this.timer.unref?.()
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
		// Cold renderer startup must not use up the visible interval.
		this.expire(VISIBLE_MS)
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
