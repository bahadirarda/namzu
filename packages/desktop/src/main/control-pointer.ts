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
#mark,#arrow{position:absolute;width:34px;height:34px;transform-origin:4px 4px}
#mark{left:-4px;top:-4px;filter:drop-shadow(0 2px 3px #071325b3) drop-shadow(0 0 5px #3488ff8c)}
#ripple{position:absolute;top:-9px;left:-9px;width:18px;height:18px;border-radius:50%;box-sizing:border-box;border:2px solid #76bbff;box-shadow:0 0 0 1px #142b48,0 0 6px #3a93ff99;opacity:0}
@media(prefers-reduced-motion:reduce){#pointer,#pointer.visible{transition:none}}
</style>
<div id="pointer" aria-hidden="true"><div id="ripple"></div><div id="mark">
<svg id="arrow" viewBox="0 0 34 34">
<path d="M4 4 28 16 17.9 18.5 22.4 27.3 17.3 30 12.8 21.1 6.4 28.2Z"
 fill="#101827" stroke="#f5faff" stroke-width="2" stroke-linejoin="round"/>
<path d="m10 11 11 5-5.4 1.3" fill="none" stroke="#79bdff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
</svg></div></div>`
const VISIBLE_MS = 3000
const LOAD_TIMEOUT_MS = 4000
type Point = {
	x: number
	y: number
	kind: 'move' | 'click' | 'drag' | 'scroll' | 'control'
}

/** A protected, click-through visual indication of an actual computer action. */
export class ControlPointer {
	private window?: BrowserWindow
	private displayId?: number
	private ready = false
	private timer?: ReturnType<typeof setTimeout>
	private pending: Point[] = []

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
			if (point.kind === 'move' && this.pending.at(-1)?.kind === 'move') this.pending.pop()
			this.pending.push(point)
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
		if (!this.ready || !this.window || this.window.isDestroyed() || this.pending.length === 0)
			return
		this.window.showInactive()
		// macOS can move a borderless window below the menu bar when it appears.
		// Use the actual content origin, including on displays with a negative origin.
		const bounds = this.window.getContentBounds()
		for (const point of this.pending) {
			const x = point.x - bounds.x
			const y = point.y - bounds.y
			if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) continue
			this.window.webContents.send('control-pointer', x, y, point.kind)
		}
		this.pending = []
		// Cold renderer startup must not use up the visible interval.
		this.expire(VISIBLE_MS)
	}
	private onDisplayChange = (_event: unknown, display: { id: number }): void => {
		if (display.id === this.displayId) this.clear()
	}
	clear(): void {
		clearTimeout(this.timer)
		this.pending = []
		const window = this.window
		this.window = undefined
		this.displayId = undefined
		this.ready = false
		screen.removeListener('display-removed', this.onDisplayChange)
		screen.removeListener('display-metrics-changed', this.onDisplayChange)
		if (window && !window.isDestroyed()) window.destroy()
	}
}
