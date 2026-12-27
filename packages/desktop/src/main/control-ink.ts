import { BrowserWindow, type Display, screen } from 'electron'
import { markProtectedByDefault } from './recording/protection.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

const MAX_MARKS = 24
const LOAD_TIMEOUT_MS = 3000
const VISIBLE_MS = 5000
const LABEL_HEIGHT = 26
const LABEL_PADDING = 10
const LABEL_FONT = 13
const EDGE = 8
const GAP = 10
// The unstyled SVG is the final frame, including when motion is reduced.
const INK_STYLE = `<style>
@media (prefers-reduced-motion: no-preference) {
  .ink > g > * { stroke-dasharray: 1 1; animation: trace 200ms ease-out backwards }
  .ink .tip { animation-duration: 75ms; animation-delay: 145ms }
  .label { transform-box: fill-box; transform-origin: center; animation: appear 135ms 90ms ease-out backwards }
}
@keyframes trace { from { stroke-dashoffset: 1; opacity: 0 } 18% { opacity: 1 } to { stroke-dashoffset: 0 } }
@keyframes appear { from { opacity: 0; transform: scale(.95) } }
</style>`
const COLORS = {
	black: '#000000',
	blue: '#42c7ff',
	cyan: '#41f4ff',
	gray: '#a4acb8',
	green: '#55eea1',
	orange: '#ffa24e',
	primary: '#f6f8ff',
	purple: '#bf8aff',
	red: '#ff6a76',
	secondary: '#c8cdd9',
	white: '#ffffff',
	yellow: '#ffe264',
} as const

export type ControlMark = {
	kind: 'circle' | 'arrow' | 'line' | 'box'
	x: number
	y: number
	x2?: number
	y2?: number
	radius?: number
	label?: string
	color?: keyof typeof COLORS
}

interface Overlay {
	window: BrowserWindow
	settle(shown: boolean): void
	timer?: ReturnType<typeof setTimeout>
}

function validCoordinate(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1000
}

function escapeText(text: string): string {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

// Estimate a single line in display points, then let SVG fit the actual glyphs
// to that length. This surface has no scripts or layout callbacks.
function glyphWidth(char: string): number {
	if (/\p{M}/u.test(char)) return 0
	if (/[ilıİj|!.,:;'\s]/u.test(char)) return LABEL_FONT * 0.3
	if (
		/[MWmw\p{Extended_Pictographic}\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(
			char,
		)
	)
		return LABEL_FONT
	return LABEL_FONT * (/\p{Lu}/u.test(char) ? 0.69 : 0.56)
}

interface Anchor {
	x: number
	y: number
	rx: number
	ry: number
}

function labelSvg(label: unknown, anchor: Anchor, width: number, height: number): string {
	if (typeof label !== 'string') return ''
	const room = width - 2 * (EDGE + LABEL_PADDING)
	if (room < 2 * LABEL_FONT || height < 2 * EDGE + LABEL_HEIGHT) return ''
	const chars = Array.from(
		label.replace(/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF\s]+/gu, ' ').trim(),
	).slice(0, 48)
	let length = Math.ceil(chars.reduce((sum, char) => sum + glyphWidth(char), 0))
	if (!length) return ''
	if (length > room) {
		while (length + LABEL_FONT > room) {
			const last = chars.pop()
			if (!last) break
			length -= glyphWidth(last)
		}
		chars.push('…')
		length = Math.floor(length + LABEL_FONT)
	}

	const { x, y, rx, ry } = anchor
	const w = length + 2 * LABEL_PADDING
	const right = width - w - EDGE
	const bottom = height - LABEL_HEIGHT - EDGE
	const cx = Math.max(EDGE, Math.min(right, x - w / 2))
	const cy = Math.max(EDGE, Math.min(bottom, y - LABEL_HEIGHT / 2))
	// Prefer a clear side perpendicular to the stroke, then the opposite side.
	const vertical = [
		[cx, y - ry - GAP - LABEL_HEIGHT],
		[cx, y + ry + GAP],
	]
	const horizontal = [
		[x + rx + GAP, cy],
		[x - rx - GAP - w, cy],
	]
	const positions = ry > rx ? [...horizontal, ...vertical] : [...vertical, ...horizontal]
	const [left, top] = positions.find(
		([a, b]) => a >= EDGE && b >= EDGE && a <= right && b <= bottom,
	) ?? [cx, y > height / 2 ? EDGE : bottom]
	return `<g class="label"><rect x="${left}" y="${top}" width="${w}" height="${LABEL_HEIGHT}" rx="${LABEL_HEIGHT / 2}" fill="#ffffff" stroke="#111318" stroke-opacity=".16"/><text x="${left + w / 2}" y="${top + LABEL_HEIGHT / 2}" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif" font-size="${LABEL_FONT}" font-weight="500" fill="#111318" textLength="${length}" lengthAdjust="spacingAndGlyphs">${escapeText(chars.join(''))}</text></g>`
}

function markSvg(mark: ControlMark, width: number, height: number): string {
	if (!mark || !validCoordinate(mark.x) || !validCoordinate(mark.y)) return ''
	const x = (mark.x * width) / 1000
	const y = (mark.y * height) / 1000
	let path: string
	let anchor: Anchor
	if (mark.kind === 'circle') {
		if (mark.radius !== undefined && !validCoordinate(mark.radius)) return ''
		const radius = Math.max(4, ((mark.radius ?? 35) * Math.min(width, height)) / 1000)
		anchor = { x, y, rx: radius, ry: radius }
		path = `<circle cx="${x}" cy="${y}" r="${radius}" pathLength="1"/>`
	} else {
		if (!validCoordinate(mark.x2) || !validCoordinate(mark.y2)) return ''
		const x2 = (mark.x2 * width) / 1000
		const y2 = (mark.y2 * height) / 1000
		anchor = {
			x: (x + x2) / 2,
			y: (y + y2) / 2,
			rx: Math.abs(x2 - x) / 2,
			ry: Math.abs(y2 - y) / 2,
		}
		switch (mark.kind) {
			case 'box':
				path = `<rect x="${Math.min(x, x2)}" y="${Math.min(y, y2)}" width="${Math.abs(x2 - x)}" height="${Math.abs(y2 - y)}" rx="4" pathLength="1"/>`
				break
			case 'line':
				path = `<path d="M ${x} ${y} L ${x2} ${y2}" pathLength="1"/>`
				break
			case 'arrow': {
				const distance = Math.hypot(x2 - x, y2 - y)
				if (distance === 0) return ''
				const tip = Math.min(18, distance * 0.44)
				const dx = ((x2 - x) / distance) * tip
				const dy = ((y2 - y) / distance) * tip
				anchor = {
					x: x2,
					y: y2,
					rx: Math.abs(dx) + Math.abs(dy) * 0.55,
					ry: Math.abs(dy) + Math.abs(dx) * 0.55,
				}
				path = `<path d="M ${x} ${y} L ${x2} ${y2}" pathLength="1"/><path class="tip" d="M ${x2 - dx + dy * 0.55} ${y2 - dy - dx * 0.55} L ${x2} ${y2} L ${x2 - dx - dy * 0.55} ${y2 - dy + dx * 0.55}" pathLength="1"/>`
				break
			}
			default:
				return ''
		}
	}
	const color =
		typeof mark.color === 'string' && Object.hasOwn(COLORS, mark.color)
			? COLORS[mark.color]
			: COLORS.blue
	const outline = color === COLORS.black ? COLORS.white : '#131720'
	return `<g class="ink" fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="${outline}" stroke-width="7">${path}</g><g stroke="${color}" stroke-width="4">${path}</g></g>${labelSvg(mark.label, anchor, width, height)}`
}

/** A temporary, inert drawing surface. A subsequent drawing replaces the one on that display. */
export class ControlInk {
	private readonly overlays = new Map<number, Overlay>()

	/** `stays` keeps a drawing until it is cleared; otherwise it goes after a few seconds. */
	constructor(private readonly stays = false) {}

	async show(
		display: Display,
		marks: readonly ControlMark[],
		current: () => boolean = () => true,
	): Promise<boolean> {
		if (!current()) return false
		this.dismiss(display.id)
		const { width, height } = display.bounds
		if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
			return false
		const illustration = marks
			.slice(0, MAX_MARKS)
			.map((mark) => markSvg(mark, width, height))
			.join('')
		if (!illustration) return false
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 ${width} ${height}">${INK_STYLE}${illustration}</svg>`
		const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
		let settle!: Overlay['settle']
		const shown = new Promise<boolean>((resolve) => {
			settle = resolve
		})
		let overlay: Overlay | undefined
		try {
			const window = new BrowserWindow({
				...display.bounds,
				...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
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
					partition: 'control-ink',
					contextIsolation: true,
					nodeIntegration: false,
					javascript: false,
					sandbox: true,
					webSecurity: true,
				},
			})
			overlay = { window, settle }
			const active = overlay
			const dismiss = () => this.dismiss(display.id, active)
			const first = this.overlays.size === 0
			this.overlays.set(display.id, active)
			window.once('closed', dismiss)
			window.webContents.once('render-process-gone', dismiss)
			if (first) {
				screen.on('display-removed', this.onDisplayChange)
				screen.on('display-metrics-changed', this.onDisplayChange)
			}
			window.setAlwaysOnTop(true, 'screen-saver')
			if (process.platform !== 'linux') showOnEveryDesktop(window)
			window.setIgnoreMouseEvents(true)
			window.setContentProtection(true)
			markProtectedByDefault(window)
			window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
			window.webContents.on('will-navigate', (event) => event.preventDefault())
			active.timer = setTimeout(dismiss, LOAD_TIMEOUT_MS)
			active.timer.unref()
			void window
				.loadURL(url)
				.then(() => {
					if (this.overlays.get(display.id) !== active) return
					if (window.isDestroyed() || !current()) return dismiss()
					clearTimeout(active.timer)
					window.showInactive()
					if (!window.isVisible() || this.overlays.get(display.id) !== active) return dismiss()
					if (!this.stays) {
						active.timer = setTimeout(dismiss, VISIBLE_MS)
						active.timer.unref()
					}
					settle(true)
				})
				.catch(dismiss)
		} catch {
			if (overlay) this.dismiss(display.id, overlay)
			settle(false)
		}
		return shown
	}

	clear(): void {
		for (const display of this.overlays.keys()) this.dismiss(display)
	}

	private onDisplayChange = (_event: unknown, display: Display, changed?: string[]): void => {
		// A drawing that stays is not taken off because the Dock or the taskbar moved.
		if (this.stays && changed?.every((metric) => metric === 'workArea')) return
		this.dismiss(display.id)
	}

	private dismiss(id: number, expected?: Overlay): void {
		const overlay = this.overlays.get(id)
		if (!overlay || (expected && overlay !== expected)) return
		this.overlays.delete(id)
		clearTimeout(overlay.timer)
		overlay.settle(false)
		if (!overlay.window.isDestroyed()) overlay.window.destroy()
		if (this.overlays.size === 0) {
			screen.removeListener('display-removed', this.onDisplayChange)
			screen.removeListener('display-metrics-changed', this.onDisplayChange)
		}
	}
}
