import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, screen } from 'electron'
import { markProtectedByDefault } from './recording/protection.js'

// The outer element is the action's hotspot. Scale, tilt and edge flips
// belong to the glyph so they cannot shift the click ring.
const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;pointer-events:none;user-select:none}
#pointer{position:absolute;left:0;top:0;opacity:0;will-change:transform;transition:opacity 140ms ease-out}
#pointer.visible{opacity:1;transition:opacity 70ms ease-out}
#mark,#arrow{position:absolute;width:22px;height:22px;transform-origin:3px 3px}
#mark{left:-3px;top:-3px;filter:drop-shadow(0 1px 1px #0006) drop-shadow(0 2px 3px #0002)}
#arrow{left:0;top:0}
#ripple{position:absolute;top:-10px;left:-10px;width:20px;height:20px;border-radius:50%;box-sizing:border-box;border:1px solid #ffffffba;box-shadow:0 0 0 .5px #0004;background:#ffffff0d;opacity:0}
@media(prefers-reduced-motion:reduce){#pointer,#pointer.visible{transition:none}}
</style>
<div id="pointer" aria-hidden="true"><div id="ripple"></div><div id="mark">
<svg id="arrow" viewBox="0 0 22 22">
<path d="M3 3C3.7 2.3 4.8 2.1 6.2 2.6L17.1 6.4C20.2 7.5 20 11.1 16.8 12L14.4 12.6Q12.9 13 12.5 14.5L11.9 17C11.1 20.2 7.5 20.3 6.4 17.1L2.6 6.2C2.1 4.8 2.3 3.7 3 3Z"
 fill="#060709" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/>
</svg></div></div>`
const VISIBLE_MS = 3000
const LOAD_TIMEOUT_MS = 4000
const PREVIEW_TIMEOUT_MS = 900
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
	private loading?: Promise<boolean>
	private timer?: ReturnType<typeof setTimeout>
	private pending: Point[] = []
	private keepLivePosition = false
	private previewResult?: {
		nonce: string
		done: (painted: boolean) => void
		timer: ReturnType<typeof setTimeout>
	}

	/** Warm the shared display's renderer, or the primary one for a regular task. */
	prepare(displayId?: number): Promise<boolean> {
		if (process.platform !== 'darwin') return Promise.resolve(false)
		const display =
			displayId === undefined
				? screen.getPrimaryDisplay()
				: screen.getAllDisplays().find((d) => d.id === displayId)
		if (!display) return Promise.resolve(false)
		clearTimeout(this.timer)
		const loading = this.ensureWindow(display)
		const expectedWindow = this.window
		return new Promise<boolean>((resolve) => {
			let settled = false
			const timer = setTimeout(() => {
				if (settled) return
				settled = true
				if (expectedWindow && this.window === expectedWindow) this.clear()
				resolve(false)
			}, LOAD_TIMEOUT_MS)
			timer.unref?.()
			void loading.then((ready) => {
				if (settled) return
				settled = true
				clearTimeout(timer)
				const current =
					ready &&
					!!expectedWindow &&
					this.window === expectedWindow &&
					!expectedWindow.isDestroyed()
				if (current && !this.previewResult) this.expire(VISIBLE_MS)
				resolve(current)
			})
		})
	}

	/** Preview a virtual move and resolve only after this renderer paints its arrival. */
	preview(point: { x: number; y: number; kind: 'move' }): Promise<boolean> {
		const display = this.beginPoint(point)
		if (!display) return Promise.resolve(false)
		this.keepLivePosition = false
		this.pending = []
		const windowPromise = this.ensureWindow(display)
		const nonce = randomUUID()
		return new Promise<boolean>((resolve) => {
			const timer = setTimeout(() => {
				this.finishPreview(nonce, false)
				this.clear()
			}, PREVIEW_TIMEOUT_MS)
			timer.unref?.()
			this.previewResult = { nonce, done: resolve, timer }
			void windowPromise.then((ready) => {
				if (this.previewResult?.nonce !== nonce) return
				if (!ready || !this.window || this.window.isDestroyed()) return this.clear()
				try {
					this.showWindow(this.window)
					const bounds = this.window.getContentBounds()
					const x = point.x - bounds.x
					const y = point.y - bounds.y
					if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return this.clear()
					this.window.webContents.send('control-pointer-preview', nonce, x, y)
				} catch {
					this.clear()
				}
			})
		})
	}

	show(point: Point, live = false): void {
		const display = this.beginPoint(point)
		if (!display) return
		this.keepLivePosition = live && (point.kind === 'click' || point.kind === 'control')
		if (point.kind === 'move' && this.pending.at(-1)?.kind === 'move') this.pending.pop()
		this.pending.push(point)
		const deliver = () => {
			try {
				this.paint()
			} catch {
				this.clear()
			}
		}
		// A new preview can follow the previous receipt in the same batch.
		if (this.ready) {
			deliver()
			return
		}
		void this.ensureWindow(display).then((ready) => {
			if (ready) deliver()
		})
		this.expire(LOAD_TIMEOUT_MS)
	}

	private beginPoint(point: Point) {
		const display =
			process.platform === 'darwin' &&
			Number.isFinite(point.x) &&
			Number.isFinite(point.y) &&
			['move', 'click', 'drag', 'scroll', 'control'].includes(point.kind) &&
			screen
				.getAllDisplays()
				.find(
					({ bounds: b }) =>
						point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height,
				)
		if (!display) {
			// A pending preview owns the only timeout on its window.
			if (this.previewResult) this.clear()
			return
		}
		this.cancelPreview()
		clearTimeout(this.timer)
		if (this.window && (this.window.isDestroyed() || this.displayId !== display.id)) this.clear()
		return display
	}

	private ensureWindow(display: ReturnType<typeof screen.getPrimaryDisplay>): Promise<boolean> {
		if (this.window && !this.window.isDestroyed() && this.displayId === display.id)
			return this.ready ? Promise.resolve(true) : (this.loading ?? Promise.resolve(false))
		if (this.window) this.clear()
		try {
			const window = new BrowserWindow({
				...display.bounds,
				// Cover the Dock as well as the work area, without activating Namzu.
				type: 'panel',
				enableLargerThanScreen: true,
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
					preload: join(dirname(fileURLToPath(import.meta.url)), '../control-pointer-preload.cjs'),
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
			window.webContents.ipc.on(
				'control-pointer-preview-painted',
				(event, nonce: unknown, painted: unknown) => {
					if (
						this.window !== window ||
						event.sender !== window.webContents ||
						typeof nonce !== 'string'
					)
						return
					if (this.previewResult?.nonce !== nonce) return
					if (painted !== true || window.isDestroyed() || !window.isVisible()) return this.clear()
					this.finishPreview(nonce, true)
				},
			)
			const dismiss = () => {
				if (this.window === window) this.clear()
			}
			window.once('closed', dismiss)
			window.webContents.once('render-process-gone', dismiss)
			screen.on('display-removed', this.onDisplayChange)
			screen.on('display-metrics-changed', this.onDisplayChange)
			const loading = window
				.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
				.then(() => {
					if (this.window !== window || window.isDestroyed()) return false
					this.ready = true
					return true
				})
				.catch(() => {
					if (this.window === window) this.clear()
					return false
				})
			this.loading = loading
			return loading
		} catch {
			this.clear()
			return Promise.resolve(false)
		}
	}

	private showWindow(window: BrowserWindow): void {
		window.showInactive()
		window.setAlwaysOnTop(true, 'screen-saver')
	}

	private finishPreview(nonce: string, painted: boolean): void {
		const pending = this.previewResult
		if (!pending || pending.nonce !== nonce) return
		clearTimeout(pending.timer)
		this.previewResult = undefined
		pending.done(painted)
		if (painted) this.expire(VISIBLE_MS)
	}

	private cancelPreview(): void {
		if (this.previewResult) this.finishPreview(this.previewResult.nonce, false)
	}

	private expire(ms: number): void {
		clearTimeout(this.timer)
		this.timer = setTimeout(() => {
			// Keep one hidden renderer at the last delivered live location.
			// Stop, pause, display changes and ending the share still release it.
			if (this.keepLivePosition && this.ready && this.window && !this.window.isDestroyed())
				this.window.hide()
			else this.clear()
		}, ms)
		this.timer.unref?.()
	}

	private paint(): void {
		if (!this.ready || !this.window || this.window.isDestroyed() || this.pending.length === 0)
			return
		this.showWindow(this.window)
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
	private onDisplayChange = (
		_event: unknown,
		display: { id: number },
		metrics?: string[],
	): void => {
		// The Dock can change workArea as an app opens. The pointer uses display bounds.
		if (display.id === this.displayId && (!metrics || metrics.some((m) => m !== 'workArea')))
			this.clear()
	}
	clear(next?: 'live'): void {
		if (next === 'live' && this.keepLivePosition && this.ready && !this.window?.isDestroyed())
			return
		this.keepLivePosition = false
		clearTimeout(this.timer)
		this.pending = []
		const window = this.window
		this.window = undefined
		this.displayId = undefined
		this.ready = false
		this.loading = undefined
		this.cancelPreview()
		screen.removeListener('display-removed', this.onDisplayChange)
		screen.removeListener('display-metrics-changed', this.onDisplayChange)
		if (window && !window.isDestroyed()) window.destroy()
	}
}
