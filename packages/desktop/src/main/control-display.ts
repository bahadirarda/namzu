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
}

/** One Subscription click, one display. Never follow the pointer onto another
 * monitor once the person has chosen to share this one. */
export class ControlDisplay {
	private selection?: Selection
	private targetRevision = 0

	constructor(
		private readonly window: BrowserWindow,
		private readonly page: string,
		private readonly allowed: () => boolean,
	) {}

	get id() {
		return this.selection?.id
	}

	get selected() {
		return this.selection?.phase === 'selected'
	}

	/** Whether a rectangle in the Mac helper's units lies on the shared display. Unknown: it does. */
	shows(area: { x: number; y: number; width: number; height: number }): boolean {
		const display = screen.getAllDisplays().find((one) => one.id === this.id)
		const scale = screen.getPrimaryDisplay().scaleFactor
		if (!display || !(scale > 0)) return true
		const { x, y, width, height } = display.bounds
		return (
			area.x < (x + width) * scale &&
			area.x + area.width > x * scale &&
			area.y < (y + height) * scale &&
			area.y + area.height > y * scale
		)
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
		const display = screen.getDisplayMatching(this.window.getBounds())
		if (display.id !== this.id || !fitsDisplay(width, height, display.bounds)) return
		return { width, height }
	}

	private mapping() {
		if (process.platform !== 'darwin' || !this.selected || this.window.isDestroyed()) return
		const display = screen.getDisplayMatching(this.window.getBounds())
		if (display.id !== this.id) return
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
		return {
			x: (x + (width * at.x) / 1000) * scale,
			y: (y + (height * at.y) / 1000) * scale,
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

	noteMetricsChanged(displayId: number, metrics: readonly string[]) {
		if (this.selection?.id === displayId && metrics.some((metric) => metric !== 'workArea'))
			this.targetRevision++
	}

	clear() {
		this.selection = undefined
	}

	prepare() {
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
		this.selection = { id: display.id, expires: performance.now() + 5000, phase: 'prepared' }
		return true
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
		return selection?.phase === 'prepared' && selection.expires > performance.now() && this.ready()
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
		selection.phase = 'selecting'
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
			(s) => s.id.startsWith('screen:') && s.display_id === String(selection.id),
		)
		if (matches.length !== 1) return null
		selection.phase = 'selected'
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
