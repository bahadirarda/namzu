import type { BrowserWindow, Display, Point, Rectangle, Screen } from 'electron'

const WIDTH = 460
const WING = 158
const HEIGHT_MIN = 54
const HEIGHT_MAX = 470
const INSET = 6
const DRAG_THRESHOLD = 4
const SNAP_MS = 180
const POLL_MS = 16
const MAX_REGIONS = 64

type Anchor = 'left' | 'center' | 'right'
type PositionWindow = Pick<
	BrowserWindow,
	'getBounds' | 'setBounds' | 'setIgnoreMouseEvents' | 'isDestroyed'
>
type PositionScreen = Pick<
	Screen,
	'getCursorScreenPoint' | 'getDisplayMatching' | 'getDisplayNearestPoint'
>

interface PositionOptions {
	notch(): boolean
	readNotch?(display: Display): Promise<{ x: number; width: number; height: number } | undefined>
	reducedMotion?(): boolean
	changed?(): void
	interactive?: boolean
}

interface HitRegion extends Rectangle {
	radius: number
}

interface Drag {
	start: Point
	origin: Rectangle
	moved: boolean
}

interface Snap {
	from: Rectangle
	to: Rectangle
	started: number
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value))
}

function hitRegion(value: unknown): HitRegion | undefined {
	if (typeof value !== 'object' || value === null) return
	const { x, y, width, height, radius = 0 } = value as Partial<HitRegion>
	if (
		typeof x !== 'number' ||
		!Number.isFinite(x) ||
		typeof y !== 'number' ||
		!Number.isFinite(y) ||
		typeof width !== 'number' ||
		!Number.isFinite(width) ||
		width <= 0 ||
		typeof height !== 'number' ||
		!Number.isFinite(height) ||
		height <= 0 ||
		typeof radius !== 'number' ||
		!Number.isFinite(radius)
	)
		return
	return { x, y, width, height, radius: clamp(radius, 0, Math.min(width, height) / 2) }
}

function inside(point: Point, region: HitRegion): boolean {
	const x = point.x - region.x
	const y = point.y - region.y
	if (x < 0 || y < 0 || x >= region.width || y >= region.height) return false
	const { radius } = region
	const dx = x - clamp(x, radius, region.width - radius)
	const dy = y - clamp(y, radius, region.height - radius)
	return dx * dx + dy * dy <= radius * radius
}

function closestAnchor(window: Rectangle, area: Rectangle): Anchor {
	const travel = area.width - window.width
	const fraction = travel <= 0 ? 0.5 : (window.x - area.x) / travel
	if (fraction < 0.25) return 'left'
	if (fraction > 0.75) return 'right'
	return 'center'
}

/** Positions one frameless bar and keeps transparent space out of the mouse event path. */
export class ControlBarPosition {
	private display?: Display
	private anchor: Anchor = 'center'
	private height = 78
	private shown = false
	private pointerHeld = false
	private drag?: Drag
	private snap?: Snap
	private regions: HitRegion[] = []
	private ignoring = false
	private timer?: ReturnType<typeof setInterval>
	private isDocked = false
	private measurement?: { key: string; gap?: { x: number; width: number; height: number } }
	private gap?: { width: number; height: number }

	constructor(
		private readonly window: PositionWindow,
		private readonly screen: PositionScreen,
		private readonly options: PositionOptions,
	) {}

	get docked(): boolean {
		return this.isDocked
	}

	get notch() {
		return this.gap
	}

	private camera(display: Display) {
		const { readNotch } = this.options
		if (!readNotch || !this.options.notch() || !display.internal) {
			this.measurement = undefined
			return
		}
		const { x, y, width, height } = display.bounds
		const key = [display.id, x, y, width, height, display.scaleFactor, display.workArea.y].join('/')
		if (this.measurement?.key === key) return this.measurement.gap
		const measurement: NonNullable<typeof this.measurement> = { key }
		this.measurement = measurement
		void readNotch(display)
			.then((gap) => {
				if (
					!gap ||
					this.measurement !== measurement ||
					this.window.isDestroyed() ||
					!this.options.notch() ||
					gap.x - WING < x ||
					gap.x + gap.width + WING > x + width
				)
					return
				measurement.gap = gap
				this.place(this.height)
			})
			.catch(() => undefined)
	}

	place(height: number): void {
		if (!Number.isFinite(height) || this.window.isDestroyed()) return
		this.height = clamp(Math.ceil(height), HEIGHT_MIN, HEIGHT_MAX)
		const display = this.display
			? this.screen.getDisplayMatching(this.window.getBounds())
			: this.screen.getDisplayNearestPoint(this.screen.getCursorScreenPoint())
		if (this.drag?.moved) {
			this.updateDrag(this.screen.getCursorScreenPoint())
			return
		}
		this.snap = undefined
		this.apply(display, this.destination(display, this.anchor))
	}

	show(): void {
		if (!this.options.interactive || this.shown || this.window.isDestroyed()) return
		this.shown = true
		this.tick()
		this.timer = setInterval(() => this.tick(), POLL_MS)
		this.timer.unref()
	}

	hide(): void {
		if (this.timer) clearInterval(this.timer)
		this.timer = undefined
		this.shown = false
		this.pointerHeld = false
		this.endDrag()
		if (this.snap && this.display && !this.window.isDestroyed())
			this.apply(this.display, this.snap.to)
		this.snap = undefined
	}

	close(): void {
		this.measurement = undefined
		this.hide()
		this.regions = []
	}

	setHitRegions(value: unknown): void {
		if (!this.options.interactive || !Array.isArray(value) || value.length > MAX_REGIONS) return
		const regions: HitRegion[] = []
		for (const item of value) {
			const region = hitRegion(item)
			if (!region) return
			regions.push(region)
		}
		this.regions = regions
		if (this.shown && !this.window.isDestroyed())
			this.updateMouse(this.screen.getCursorScreenPoint())
	}

	setPointerHeld(value: unknown): void {
		if (!this.shown || this.window.isDestroyed() || typeof value !== 'boolean') return
		const cursor = this.screen.getCursorScreenPoint()
		if (value && !this.hitsWindow(cursor)) return
		this.pointerHeld = value
		this.updateMouse(cursor)
	}

	beginDrag(): void {
		if (!this.shown || this.drag || this.window.isDestroyed()) return
		const start = this.screen.getCursorScreenPoint()
		if (!this.hitsWindow(start)) return
		this.snap = undefined
		this.drag = { start, origin: this.window.getBounds(), moved: false }
		this.updateMouse(start)
	}

	endDrag(): void {
		const drag = this.drag
		if (!drag || this.window.isDestroyed()) return
		const cursor = this.screen.getCursorScreenPoint()
		this.updateDrag(cursor)
		this.drag = undefined
		const from = this.window.getBounds()
		const display = this.display ?? this.screen.getDisplayMatching(from)
		if (drag.moved) this.anchor = closestAnchor(from, display.workArea)
		const to = this.destination(display, this.anchor)
		if (!this.shown || this.options.reducedMotion?.()) this.apply(display, to)
		else if (from.x !== to.x || from.y !== to.y) this.snap = { from, to, started: Date.now() }
		this.updateMouse(cursor)
	}

	private destination(display: Display, anchor: Anchor): Rectangle {
		const gap = this.camera(display)
		if (gap)
			return {
				x: gap.x - WING,
				y: display.bounds.y,
				width: gap.width + 2 * WING,
				height: this.height,
			}
		const area = display.workArea
		const width = Math.min(WIDTH, area.width)
		const top = area.y + INSET
		const y = clamp(top, area.y, area.y + area.height - 1)
		const height = Math.min(this.height, area.y + area.height - y)
		const fraction = anchor === 'left' ? 0 : anchor === 'right' ? 1 : 0.5
		const x = area.x + Math.round((area.width - width) * fraction)
		return { x, y, width, height }
	}

	private apply(display: Display, bounds: Rectangle): void {
		this.display = display
		const current = this.window.getBounds()
		if (
			current.x !== bounds.x ||
			current.y !== bounds.y ||
			current.width !== bounds.width ||
			current.height !== bounds.height
		)
			this.window.setBounds(bounds)
		const gap = this.measurement?.gap
		// The camera strip is outside the ordinary workspace. Some window managers
		// constrain even a floating window to the menu bar's lower edge.
		if (gap && this.window.getBounds().y !== display.bounds.y) {
			if (this.measurement) this.measurement.gap = undefined
			this.apply(display, this.destination(display, this.anchor))
			return
		}
		const docked = !!gap
		if (
			this.isDocked !== docked ||
			this.gap?.width !== gap?.width ||
			this.gap?.height !== gap?.height
		) {
			this.isDocked = docked
			this.gap = gap ? { width: gap.width, height: gap.height } : undefined
			this.options.changed?.()
		}
	}

	private updateDrag(cursor: Point): void {
		const drag = this.drag
		if (!drag) return
		const dx = cursor.x - drag.start.x
		const dy = cursor.y - drag.start.y
		if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
		drag.moved = true
		const display = this.screen.getDisplayNearestPoint(cursor)
		const bounds = this.destination(display, 'center')
		const area = display.workArea
		if (!this.measurement?.gap) {
			bounds.x = clamp(drag.origin.x + dx, area.x, area.x + area.width - bounds.width)
			bounds.y = clamp(drag.origin.y + dy, area.y, area.y + area.height - bounds.height)
		}
		this.apply(display, bounds)
	}

	private tick(): void {
		if (this.window.isDestroyed()) {
			this.close()
			return
		}
		const cursor = this.screen.getCursorScreenPoint()
		if (this.drag) this.updateDrag(cursor)
		else if (this.snap && this.display) {
			const { from, to, started } = this.snap
			const elapsed = clamp((Date.now() - started) / SNAP_MS, 0, 1)
			const progress = this.options.reducedMotion?.() ? 1 : 1 - (1 - elapsed) ** 3
			this.apply(this.display, {
				...to,
				x: Math.round(from.x + (to.x - from.x) * progress),
				y: Math.round(from.y + (to.y - from.y) * progress),
			})
			if (progress === 1) this.snap = undefined
		}
		this.updateMouse(cursor)
	}

	private hitsWindow(cursor: Point): boolean {
		const { x, y, width, height } = this.window.getBounds()
		const local = { x: cursor.x - x, y: cursor.y - y }
		return (
			local.x >= 0 &&
			local.y >= 0 &&
			local.x < width &&
			local.y < height &&
			this.regions.some((region) => inside(local, region))
		)
	}

	private updateMouse(cursor: Point): void {
		if (!this.shown) return
		const ignore = !this.drag && !this.pointerHeld && !this.hitsWindow(cursor)
		if (ignore === this.ignoring) return
		this.ignoring = ignore
		if (ignore) this.window.setIgnoreMouseEvents(true, { forward: true })
		else this.window.setIgnoreMouseEvents(false)
	}
}
