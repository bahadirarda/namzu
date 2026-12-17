import { BrowserWindow, type Display, screen } from 'electron'
import { markProtectedByDefault } from './recording/protection.js'

const MAX_MARKS = 24
const LOAD_TIMEOUT_MS = 3000
const VISIBLE_MS = 5000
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
	timer?: ReturnType<typeof setTimeout>
}

function validCoordinate(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1000
}

function escapeText(text: string): string {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function labelSvg(label: unknown, x: number, y: number, width: number, height: number): string {
	if (typeof label !== 'string') return ''
	const text = Array.from(label.replace(/[\p{Cc}\p{Cf}\uFFFE\uFFFF]/gu, ' ').trim())
		.slice(0, 48)
		.join('')
	if (!text) return ''
	const right = x > width / 2
	const tx = Math.max(10, Math.min(width - 10, x + (right ? -10 : 10)))
	const ty = Math.max(17, Math.min(height - 7, y >= 30 ? y - 11 : y + 23))
	return `<text x="${tx}" y="${ty}" text-anchor="${right ? 'end' : 'start'}" font-family="system-ui,sans-serif" font-size="17" font-weight="650" fill="#fff" stroke="#131720" stroke-width="5" stroke-linejoin="round" paint-order="stroke">${escapeText(text)}</text>`
}

function markSvg(mark: ControlMark, width: number, height: number): string {
	if (!mark || !validCoordinate(mark.x) || !validCoordinate(mark.y)) return ''
	const x = (mark.x * width) / 1000
	const y = (mark.y * height) / 1000
	let path: string
	if (mark.kind === 'circle') {
		if (mark.radius !== undefined && !validCoordinate(mark.radius)) return ''
		const radius = Math.max(4, ((mark.radius ?? 35) * Math.min(width, height)) / 1000)
		path = `<circle cx="${x}" cy="${y}" r="${radius}"/>`
	} else {
		if (!validCoordinate(mark.x2) || !validCoordinate(mark.y2)) return ''
		const x2 = (mark.x2 * width) / 1000
		const y2 = (mark.y2 * height) / 1000
		switch (mark.kind) {
			case 'box':
				path = `<rect x="${Math.min(x, x2)}" y="${Math.min(y, y2)}" width="${Math.abs(x2 - x)}" height="${Math.abs(y2 - y)}" rx="4"/>`
				break
			case 'line':
				path = `<path d="M ${x} ${y} L ${x2} ${y2}"/>`
				break
			case 'arrow': {
				const distance = Math.hypot(x2 - x, y2 - y)
				if (distance === 0) return ''
				const tip = Math.min(18, distance * 0.44)
				const dx = ((x2 - x) / distance) * tip
				const dy = ((y2 - y) / distance) * tip
				path = `<path d="M ${x} ${y} L ${x2} ${y2} M ${x2 - dx + dy * 0.55} ${y2 - dy - dx * 0.55} L ${x2} ${y2} L ${x2 - dx - dy * 0.55} ${y2 - dy + dx * 0.55}"/>`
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
	return `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="${outline}" stroke-width="7">${path}</g><g stroke="${color}" stroke-width="4">${path}</g></g>${labelSvg(mark.label, x, y, width, height)}`
}

/** A temporary, inert drawing surface. A subsequent drawing replaces the one on that display. */
export class ControlInk {
	private readonly overlays = new Map<number, Overlay>()

	show(display: Display, marks: readonly ControlMark[]): void {
		this.dismiss(display.id)
		const { width, height } = display.bounds
		if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
		const illustration = marks
			.slice(0, MAX_MARKS)
			.map((mark) => markSvg(mark, width, height))
			.join('')
		if (!illustration) return
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 ${width} ${height}">${illustration}</svg>`
		const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
		let overlay: Overlay | undefined
		try {
			const window = new BrowserWindow({
				...display.bounds,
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
			overlay = { window }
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
			if (process.platform !== 'linux')
				window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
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
					if (this.overlays.get(display.id) !== active || window.isDestroyed()) return
					clearTimeout(active.timer)
					window.showInactive()
					active.timer = setTimeout(dismiss, VISIBLE_MS)
					active.timer.unref()
				})
				.catch(dismiss)
		} catch {
			if (overlay) this.dismiss(display.id, overlay)
		}
	}

	clear(): void {
		for (const display of this.overlays.keys()) this.dismiss(display)
	}

	private onDisplayChange = (_event: unknown, display: Display): void => {
		this.dismiss(display.id)
	}

	private dismiss(id: number, expected?: Overlay): void {
		const overlay = this.overlays.get(id)
		if (!overlay || (expected && overlay !== expected)) return
		this.overlays.delete(id)
		clearTimeout(overlay.timer)
		if (!overlay.window.isDestroyed()) overlay.window.destroy()
		if (this.overlays.size === 0) {
			screen.removeListener('display-removed', this.onDisplayChange)
			screen.removeListener('display-metrics-changed', this.onDisplayChange)
		}
	}
}
