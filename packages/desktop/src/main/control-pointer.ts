import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, screen } from 'electron'
import { markProtectedByDefault } from './recording/protection.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

// The outer element is the action's hotspot. Scale, tilt and edge flips
// belong to the glyph so they cannot shift the click ring.
const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;pointer-events:none;user-select:none}
#pointer{position:absolute;left:0;top:0;opacity:0;will-change:transform;transition:opacity 140ms ease-out}
#pointer.visible{opacity:1;transition:opacity 70ms ease-out}
#mark,#arrow{position:absolute;width:22px;height:22px;transform-origin:3px 3px}
#mark{left:-3px;top:-3px;transition:rotate 160ms ease-out;filter:drop-shadow(0 1px 1px #0006) drop-shadow(0 2px 3px #0002)}
#arrow{left:0;top:0}
#ripple{position:absolute;top:-10px;left:-10px;width:20px;height:20px;border-radius:50%;box-sizing:border-box;border:1px solid #ffffffba;box-shadow:0 0 0 .5px #0004;background:#ffffff0d;opacity:0}
#arrow{transition:scale 60ms ease-out}
#pointer.pressed #arrow{scale:.82}
#pointer.pressed #ripple{opacity:.6;scale:.7}
@media(prefers-reduced-motion:reduce){#pointer,#pointer.visible,#mark,#arrow{transition:none}}
</style>
<div id="pointer" aria-hidden="true"><div id="ripple"></div><div id="mark">
<svg id="arrow" viewBox="0 0 22 22">
<path d="M3 3C3.7 2.3 4.8 2.1 6.2 2.6L17.1 6.4C20.2 7.5 20 11.1 16.8 12L14.4 12.6Q12.9 13 12.5 14.5L11.9 17C11.1 20.2 7.5 20.3 6.4 17.1L2.6 6.2C2.1 4.8 2.3 3.7 3 3Z"
 fill="#060709" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/>
</svg></div></div>`
const VISIBLE_MS = 3000
const LOAD_TIMEOUT_MS = 4000
const PREVIEW_TIMEOUT_MS = 900
/** How long the pointer takes to come in the first time. The renderer's own glide in is as long. */
const ENTRY_MS = 180
/** The longest an input waits for the pointer, so that a window that never loads holds up nothing. */
const ARRIVE_LIMIT_MS = 400
type Point = {
	x: number
	y: number
	kind: 'move' | 'click' | 'drag' | 'scroll' | 'control'
}

/** The pace of the live session's pointer: the time grows with the logarithm of the
 * distance, about 41 ms for 100 points and 115 ms for 600. */
function liveTravel(distance: number): number {
	return ((600 * Math.log1p(distance / 100)) / Math.log(7) / 5200) * 1000
}

/** A protected, click-through visual indication of an actual computer action. */
export class ControlPointer {
	private window?: BrowserWindow
	private displayId?: number
	private ready = false
	private loading?: Promise<boolean>
	private timer?: ReturnType<typeof setTimeout>
	private pending: (Point & { ms?: number })[] = []
	private keepLivePosition = false
	/** Set while the live session controls the screen: the pointer stays in view, moves at the live
	 * pace and can look pressed. A full clear resets it. */
	stays = false
	private down = false
	/** How far the live session turned the pointer, in degrees clockwise. */
	private angle = 0
	/** Where the pointer was last sent, and when it is there. */
	private at?: { x: number; y: number }
	private arrival = 0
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
		this.at = { x: point.x, y: point.y }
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
					this.window.webContents.send(
						'control-pointer-preview',
						nonce,
						x,
						y,
						...(this.stays ? [true] : []),
					)
				} catch {
					this.clear()
				}
			})
		})
	}

	/** While the pointer stays, a promise for its arrival, so that an input can go out when it is
	 * there. `travel` is how long this move takes, as a leg of a drag. */
	show(point: Point, live = false, travel?: number): Promise<void> | undefined {
		const display = this.beginPoint(point)
		if (!display) return
		this.keepLivePosition = live && (point.kind === 'click' || point.kind === 'control')
		if (point.kind === 'move' && this.pending.at(-1)?.kind === 'move') this.pending.pop()
		const ms = this.stays ? this.travelTo(point, travel) : undefined
		this.at = { x: point.x, y: point.y }
		this.pending.push(ms === undefined ? point : { ...point, ms })
		const deliver = () => {
			try {
				this.paint()
			} catch {
				this.clear()
			}
		}
		// A new preview can follow the previous receipt in the same batch.
		if (this.ready) deliver()
		else {
			void this.ensureWindow(display).then((ready) => {
				if (ready) deliver()
			})
			this.expire(LOAD_TIMEOUT_MS)
		}
		return ms ? this.arrive() : undefined
	}

	/** Whether a button is down, for the pointer of a live session to look pressed. */
	set pressed(down: boolean) {
		if (this.down === down) return
		this.down = down
		this.sendPressed()
	}

	private sendPressed(): void {
		if (!this.ready || !this.window || this.window.isDestroyed()) return
		try {
			this.window.webContents.send('control-pointer-pressed', this.down)
		} catch {
			this.clear()
		}
	}

	/** Turns the glyph about its tip, so that the point it marks stays where it is. */
	turn(degrees: number): void {
		this.angle = degrees % 360
		this.sendAngle()
	}

	private sendAngle(): void {
		if (!this.ready || !this.window || this.window.isDestroyed()) return
		try {
			this.window.webContents.send('control-pointer-angle', this.angle)
		} catch {
			this.clear()
		}
	}

	private travelTo(point: Point, travel: number | undefined): number {
		const now = performance.now()
		const distance = this.at ? Math.hypot(point.x - this.at.x, point.y - this.at.y) : 0
		const ms = Math.round(
			!this.at
				? ENTRY_MS
				: distance > 0
					? (travel ?? liveTravel(distance))
					: Math.max(0, this.arrival - now),
		)
		this.arrival = now + ms
		return ms
	}

	private arrive(): Promise<void> {
		const loading = this.ready ? Promise.resolve(true) : (this.loading ?? Promise.resolve(false))
		return new Promise((resolve) => {
			const limit = setTimeout(resolve, ARRIVE_LIMIT_MS)
			const done = () => {
				clearTimeout(limit)
				resolve()
			}
			void loading.then((ready) => {
				const left = ready ? this.arrival - performance.now() : 0
				if (left > 0) setTimeout(done, left)
				else done()
			})
		})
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
		if (this.window && (this.window.isDestroyed() || this.displayId !== display.id)) {
			const { stays, angle } = this
			this.clear()
			this.stays = stays
			this.angle = angle
		}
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
			showOnEveryDesktop(window)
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
					if (this.down) this.sendPressed()
					if (this.angle) this.sendAngle()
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
		if (this.stays) return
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
			if (point.ms === undefined) {
				this.window.webContents.send('control-pointer', x, y, point.kind)
				continue
			}
			// A glide starts when it is painted, later than asked on a window that had to load.
			this.arrival = performance.now() + point.ms
			this.window.webContents.send('control-pointer', x, y, point.kind, point.ms, true)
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
		if (
			next === 'live' &&
			(this.stays || this.keepLivePosition) &&
			this.ready &&
			!this.window?.isDestroyed()
		) {
			this.pressed = false
			return
		}
		this.keepLivePosition = false
		this.stays = false
		this.down = false
		this.angle = 0
		this.at = undefined
		this.arrival = 0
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
