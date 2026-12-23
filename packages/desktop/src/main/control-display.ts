import {
	type BrowserWindow,
	type DisplayMediaRequestHandlerHandlerRequest,
	type Streams,
	desktopCapturer,
	screen,
	systemPreferences,
} from 'electron'
import { normalizedPixel } from './live-pointer-pair.js'
import type { DisplayPoint } from './live-screen-point.js'

function canRecordScreen() {
	const status = systemPreferences.getMediaAccessStatus('screen')
	// macOS can request access when the first user-initiated capture starts.
	return status === 'granted' || status === 'not-determined'
}

/** The codec can round a dimension to even pixels. Never stretch a crop. */
function fitsDisplay(width: number, height: number, bounds: { width: number; height: number }) {
	return (
		bounds.width > 0 &&
		bounds.height > 0 &&
		Math.abs(width * bounds.height - height * bounds.width) <=
			2 * Math.max(bounds.width, bounds.height)
	)
}

interface Selection {
	id: number
	expires: number
	phase: 'prepared' | 'selecting' | 'selected'
	/** Set when the person shares their other screens too. */
	all?: Screens
}

/** Every screen of one share: the bar's own first, then the others. */
interface Screens {
	shared: number[]
	/** The number each display is called by, counted left to right and then downwards. */
	readonly numbers: ReadonlyMap<number, number>
	/** The displays a capture is still to be asked for, in the order of `shared`. */
	readonly queue: number[]
	/** The display sent large. Points, clicks and drawings are on this one. */
	view: number
	/** The display the pointer was last seen to settle on, and one it may be moving to. */
	pointer: number
	arriving?: number
}

/**
 * One Subscription click shares the bar's display, and with the person's word their other screens
 * too. One of them is sent large and it is the only one anything points at: a point is never moved
 * to a display that was not being sent large when it was planned.
 */
export class ControlDisplay {
	private selection?: Selection
	private targetRevision = 0
	/** How many times larger the whole picture is than the large screen in it, each way. */
	private whole = { x: 1, y: 1 }

	constructor(
		private readonly window: BrowserWindow,
		private readonly page: string,
		private readonly allowed: () => boolean,
	) {}

	/** The display sent large. */
	get id() {
		return this.selection?.all?.view ?? this.selection?.id
	}

	get selected() {
		return this.selection?.phase === 'selected'
	}

	/** The numbers of the screens of a share with others, in the order they are captured. */
	get screens(): number[] | undefined {
		const all = this.selection?.all
		return all?.shared.map((id) => all.numbers.get(id) as number)
	}

	/** Their sizes in their own pixels, in the same order. */
	get sizes(): { width: number; height: number }[] | undefined {
		const displays = screen.getAllDisplays()
		return this.selection?.all?.shared.map((id) => {
			const display = displays.find((one) => one.id === id)
			const { width = 0, height = 0 } = display?.bounds ?? {}
			const scale = display?.scaleFactor ?? 1
			return { width: Math.round(width * scale), height: Math.round(height * scale) }
		})
	}

	/** The number of the screen sent large, in a share with others. */
	get viewed(): number | undefined {
		const all = this.selection?.all
		return all?.numbers.get(all.view)
	}

	/** What "this screen" means in a share with others: the shared screen the bar is on now, or the
	 * large one where the bar is on a screen that is not shared. */
	here(): number | undefined {
		const all = this.selection?.all
		if (!all || this.window.isDestroyed()) return
		const at = screen.getDisplayMatching(this.window.getBounds()).id
		return all.numbers.get(all.shared.includes(at) ? at : all.view)
	}

	/** The display sent large, where it is still there to point at. */
	shownDisplay() {
		const selection = this.selection
		if (!selection || this.window.isDestroyed()) return
		const all = selection.all
		if (all) {
			// A screen that left the picture is not pointed at while another one takes its place.
			if (!all.shared.includes(all.view)) return
			return screen.getAllDisplays().find((one) => one.id === all.view)
		}
		const display = screen.getDisplayMatching(this.window.getBounds())
		return display.id === selection.id ? display : undefined
	}

	/** Sends the screen of this number large, where it is one of the shared ones. */
	show(number: number): boolean {
		const all = this.selection?.all
		const id = all?.shared.find((one) => all.numbers.get(one) === number)
		if (!all || id === undefined) return false
		all.view = id
		return true
	}

	/**
	 * The page's word on which screens are in its picture: one could not be captured, or its capture
	 * ended. A number: the large one is not among them, and this screen takes its place.
	 */
	kept(numbers: readonly unknown[]): number | undefined {
		const all = this.selection?.all
		if (!all) return
		all.shared = all.shared.filter((id) => numbers.includes(all.numbers.get(id)))
		// Nothing more is captured for this share.
		all.queue.length = 0
		const next = all.shared[0]
		if (next !== undefined && !all.shared.includes(all.view)) return all.numbers.get(next)
	}

	/** The person turned the other screens off: only the screen of this number stays shared. */
	only(number: number) {
		const all = this.selection?.all
		if (!all || !this.show(number)) return
		all.shared = [all.view]
		all.queue.length = 0
	}

	/**
	 * A display is gone. `end`: it was all that was shared. A number: it was the large one, and this
	 * screen takes its place. Undefined: nothing the share shows has changed.
	 */
	removed(id: number): 'end' | number | undefined {
		const selection = this.selection
		if (!selection) return
		const all = selection.all
		if (!all) return selection.id === id ? 'end' : undefined
		if (!all.shared.includes(id)) return
		all.shared = all.shared.filter((one) => one !== id)
		const next = all.shared[0]
		if (next === undefined) return 'end'
		if (all.view === id) return all.numbers.get(next)
	}

	/**
	 * The screen to send large because the person's pointer went to it: asked now and again, and
	 * answered once the pointer has stayed there from one question to the next. A screen the model
	 * chose to look at stays until the pointer moves to another one.
	 */
	followed(): number | undefined {
		const all = this.selection?.all
		if (!all || !this.selected) return
		const at = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
		if (at === all.pointer) {
			all.arriving = undefined
			return
		}
		if (at !== all.arriving) {
			all.arriving = at
			return
		}
		all.arriving = undefined
		all.pointer = at
		if (at !== all.view && all.shared.includes(at)) return all.numbers.get(at)
	}

	/** Whether a rectangle in the Mac helper's units lies on a shared display. Unknown: it does. */
	shows(area: { x: number; y: number; width: number; height: number }): boolean {
		const ids = this.selection?.all?.shared ?? [this.id]
		const displays = screen.getAllDisplays()
		const scale = screen.getPrimaryDisplay().scaleFactor
		return ids.some((id) => {
			const display = displays.find((one) => one.id === id)
			if (!display || !(scale > 0)) return true
			const { x, y, width, height } = display.bounds
			return (
				area.x < (x + width) * scale &&
				area.x + area.width > x * scale &&
				area.y < (y + height) * scale &&
				area.y + area.height > y * scale
			)
		})
	}

	/** A point in video pixels is useful only for an uncropped picture of the selected display. */
	pictureSize(raw: unknown) {
		if (
			!raw ||
			typeof raw !== 'object' ||
			!('width' in raw) ||
			!('height' in raw) ||
			!this.selected ||
			this.window.isDestroyed()
		)
			return
		const { width, height } = raw
		const whole = 'whole' in raw ? (raw.whole as { width?: unknown; height?: unknown }) : undefined
		if (
			typeof width !== 'number' ||
			typeof height !== 'number' ||
			!Number.isSafeInteger(width) ||
			!Number.isSafeInteger(height) ||
			width < 1 ||
			height < 1 ||
			Math.max(width, height) > 2720
		)
			return
		const display = this.shownDisplay()
		if (!display || !fitsDisplay(width, height, display.bounds)) return
		// The large screen is at the top left of the whole picture, the small ones below or beside it.
		const times = (all: unknown, part: number) =>
			this.selection?.all && typeof all === 'number' && all >= part && all <= part * 2
				? all / part
				: 1
		this.whole = { x: times(whole?.width, width), y: times(whole?.height, height) }
		return { width, height }
	}

	/**
	 * A place given in thousandths of the whole picture, in thousandths of the large screen.
	 * Undefined for a place among the small screens, which nothing points at.
	 */
	large(at: { x: number; y: number }): { x: number; y: number } | undefined {
		const x = at.x * this.whole.x
		const y = at.y * this.whole.y
		if (x <= 1000 && y <= 1000) return { x, y }
	}

	private mapping() {
		if (process.platform !== 'darwin' || !this.selected || this.window.isDestroyed()) return
		const display = this.shownDisplay()
		if (!display) return
		const { x, y, width, height } = display.bounds
		const scale = screen.getPrimaryDisplay().scaleFactor
		if (
			![x, y, width, height, scale].every(Number.isFinite) ||
			width <= 0 ||
			height <= 0 ||
			scale <= 0
		)
			return
		return { x, y, width, height, scale }
	}

	/** The Mac helper reports all windows in primary-display backing pixels.
	 * Translate the chosen display's global point origin before scaling. */
	controlPoint(at: DisplayPoint): DisplayPoint | undefined {
		const map = this.mapping()
		if (!map || ![at.x, at.y].every((n) => Number.isInteger(n) && n >= 0 && n < 1000)) return
		const { x, y, width, height, scale } = map
		const pixel = at.pixel
		if (pixel) {
			if (
				normalizedPixel(pixel.x, pixel.width) !== at.x ||
				normalizedPixel(pixel.y, pixel.height) !== at.y ||
				!fitsDisplay(pixel.width, pixel.height, map)
			)
				return
			return {
				x: (x + (width * pixel.x) / pixel.width) * scale,
				y: (y + (height * pixel.y) / pixel.height) * scale,
			}
		}
		const large = this.large(at)
		if (!large || large.x >= 1000 || large.y >= 1000) return
		return {
			x: (x + (width * large.x) / 1000) * scale,
			y: (y + (height * large.y) / 1000) * scale,
		}
	}

	/** Electron draws the overlay in global screen points, even on mixed-DPI displays. */
	pointerPoint(point: DisplayPoint): DisplayPoint | undefined {
		const map = this.mapping()
		if (!map) return
		const x = point.x / map.scale
		const y = point.y / map.scale
		if (x >= map.x && x < map.x + map.width && y >= map.y && y < map.y + map.height) return { x, y }
	}

	/** Continuity of the shared display, independent of whether the bar has focus. */
	taskContext(): string | undefined {
		const selection = this.selection
		if (selection?.phase !== 'selected' || this.window.isDestroyed()) return
		// With several screens the work goes on across them: what was planned on one view is ended
		// when another takes its place, not by this.
		if (selection.all) return [this.targetRevision, 'screens', selection.id].join(':')
		const display = screen.getDisplayMatching(this.window.getBounds())
		if (display.id !== selection.id) return
		const { x, y, width, height } = display.bounds
		return [
			this.targetRevision,
			display.id,
			x,
			y,
			width,
			height,
			display.scaleFactor,
			display.rotation,
		].join(':')
	}

	/** True when the large screen of a share with others changed its size or place. */
	noteMetricsChanged(displayId: number, metrics: readonly string[]): boolean {
		if (this.id !== displayId || !metrics.some((metric) => metric !== 'workArea')) return false
		if (this.selection?.all) return true
		this.targetRevision++
		return false
	}

	clear() {
		this.selection = undefined
		this.whole = { x: 1, y: 1 }
	}

	prepare(others = false) {
		if (!this.ready() || this.selection) return false
		const bounds = this.window.getBounds()
		const point = screen.getCursorScreenPoint()
		// Keyboard activation may leave the pointer away from the sharing notice.
		const overBar =
			point.x >= bounds.x &&
			point.x < bounds.x + bounds.width &&
			point.y >= bounds.y &&
			point.y < bounds.y + bounds.height
		const bar = screen.getDisplayMatching(bounds)
		const display = overBar ? screen.getDisplayNearestPoint(point) : bar
		if (display.id <= 0 || display.id !== bar.id) return false
		this.targetRevision++
		this.whole = { x: 1, y: 1 }
		const all = others ? this.screensAround(display.id) : undefined
		this.selection = {
			id: display.id,
			expires: performance.now() + 5000,
			phase: 'prepared',
			...(all ? { all } : {}),
		}
		return true
	}

	private screensAround(chosen: number): Screens | undefined {
		const ids = screen
			.getAllDisplays()
			.filter((one) => one.id > 0)
			.sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
			.map((one) => one.id)
		if (ids.length < 2 || !ids.includes(chosen)) return
		const shared = [chosen, ...ids.filter((id) => id !== chosen)]
		return {
			shared,
			numbers: new Map(ids.map((id, at) => [id, at + 1])),
			queue: [...shared],
			view: chosen,
			pointer: chosen,
		}
	}

	private ready() {
		const win = this.window
		return (
			!win.isDestroyed() &&
			win.isVisible() &&
			win.isFocused() &&
			win.webContents.mainFrame.url === this.page &&
			this.allowed()
		)
	}

	canRequest() {
		const selection = this.selection
		if (!selection || selection.expires <= performance.now()) return false
		const more = selection.phase === 'selected' && !!selection.all?.queue.length
		return (selection.phase === 'prepared' || more) && this.ready()
	}

	private async select(request: DisplayMediaRequestHandlerHandlerRequest): Promise<Streams | null> {
		const selection = this.selection
		if (
			!selection ||
			!this.canRequest() ||
			!request.userGesture ||
			!request.videoRequested ||
			request.audioRequested ||
			request.frame !== this.window.webContents.mainFrame
		)
			return null
		if (selection.phase === 'prepared') selection.phase = 'selecting'
		// One capture for each shared screen, asked for one after another: the large one first.
		const target = selection.all ? selection.all.queue.shift() : selection.id
		if (!canRecordScreen()) return null
		const sources = await desktopCapturer.getSources({
			types: ['screen'],
			thumbnailSize: { width: 0, height: 0 },
			fetchWindowIcons: false,
		})
		if (
			this.selection !== selection ||
			!canRecordScreen() ||
			!this.ready() ||
			request.frame !== this.window.webContents.mainFrame ||
			screen.getDisplayMatching(this.window.getBounds()).id !== selection.id
		)
			return null
		const matches = sources.filter(
			(s) => s.id.startsWith('screen:') && s.display_id === String(target),
		)
		if (matches.length !== 1) return null
		selection.phase = 'selected'
		// The other screens' captures follow this one.
		if (selection.all) selection.expires = performance.now() + 5000
		return { video: matches[0] }
	}

	handle = (
		request: DisplayMediaRequestHandlerHandlerRequest,
		reply: (streams: Streams | null) => void,
	) => {
		// Electron 44 expects null on denial. An empty object throws for video requests.
		void this.select(request).then(reply, () => reply(null))
	}
}
