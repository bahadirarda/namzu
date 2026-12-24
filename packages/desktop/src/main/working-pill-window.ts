import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, type Display, ipcMain, screen } from 'electron'
import { brandName } from './brand.js'
import { readControlNotch } from './control-notch.js'
import type { DesktopDiagnosticSink } from './diagnostics.js'
import { markProtectedByDefault } from './recording/protection.js'
import { screenTaskTop } from './screen-task-placement.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'
import {
	PILL_APPROVAL_HEIGHT,
	PILL_COLLAPSED_HEIGHT,
	PILL_LASTING_HEIGHT,
	PILL_WIDTH,
	brandPillView,
	pillPage,
} from './working-pill-page.js'
import type { PillAction, PillSurface, PillView } from './working-pill.js'

/** The height the pill needs for what it shows. */
export function pillHeight(view: PillView): number {
	if (!view.approval) return PILL_COLLAPSED_HEIGHT
	return view.approval.choices.includes('always') ? PILL_LASTING_HEIGHT : PILL_APPROVAL_HEIGHT
}

/** Near the top centre of a display's work area. */
export function pillPlacement(
	display: Pick<Display, 'workArea'>,
	height: number,
): { x: number; y: number; width: number; height: number } {
	const area = display.workArea
	const width = Math.min(area.width, PILL_WIDTH)
	const inset = Math.min(10, Math.max(0, area.height - height))
	return {
		x: Math.round(area.x + (area.width - width) / 2),
		y: area.y + inset,
		width,
		height: Math.min(height, area.height - inset),
	}
}

/**
 * The pill as a window of its own: always on top, never taking focus from the application being
 * driven, and excluded from screen capture so the model neither sees nor clicks it.
 *
 * - Windows: `setContentProtection(true)` sets the display affinity that leaves a window out of
 *   screenshots and recordings (WDA_EXCLUDEFROMCAPTURE on Windows 10 2004 and later).
 * - macOS: the same call sets the window's sharing type to none.
 * - Linux: the call does nothing (no display server offers it); the pill is small, sits above the
 *   top edge of the work area, and the agent is told nothing about it, but a screenshot may include it.
 */
export function createPillSurface(
	act: (action: PillAction) => void,
	diagnostics?: DesktopDiagnosticSink,
	notch: () => boolean = () => false,
): PillSurface {
	const window = new BrowserWindow({
		...(process.platform === 'darwin' ? { type: 'panel' as const, acceptFirstMouse: true } : {}),
		show: false,
		width: PILL_WIDTH,
		height: PILL_COLLAPSED_HEIGHT,
		frame: false,
		transparent: true,
		resizable: false,
		movable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		skipTaskbar: true,
		focusable: false,
		hasShadow: false,
		alwaysOnTop: true,
		title: `${brandName()} working`,
		webPreferences: {
			preload: join(dirname(fileURLToPath(import.meta.url)), '../pill-preload.cjs'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true,
		},
	})
	window.setAlwaysOnTop(true, 'screen-saver')
	if (process.platform !== 'linux') showOnEveryDesktop(window)
	// Left out of what the screen shows anything that captures it, including the agent's own look.
	// `NAMZU_PILL_CAPTURABLE=1` leaves it in, only so a picture of the desktop can show the pill.
	const capturable = process.env.NAMZU_PILL_CAPTURABLE === '1'
	window.setContentProtection(!capturable)
	if (!capturable) markProtectedByDefault(window)
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	window.webContents.on('will-navigate', (event) => event.preventDefault())
	const listener = (event: Electron.IpcMainEvent, action: unknown) => {
		if (event.sender !== window.webContents) return
		const read = readAction(action)
		if (read) act(read)
	}
	ipcMain.on('pill:action', listener)
	let ready = false
	let disposed = false
	let last: PillView | undefined
	const dispose = () => {
		if (disposed) return
		disposed = true
		last = undefined
		ipcMain.removeListener('pill:action', listener)
	}
	window.once('closed', dispose)
	const destroy = () => {
		dispose()
		if (!window.isDestroyed()) window.destroy()
	}
	const push = () => {
		if (!ready || !last || window.isDestroyed()) return
		window.webContents.send('pill:flags', {
			// Asked for on every platform; it takes effect where the system offers it.
			captureExcluded: !capturable,
			captureEffective:
				!capturable && (process.platform === 'win32' || process.platform === 'darwin'),
			focusable: window.isFocusable(),
		})
		window.webContents.send('pill:view', last)
		// Shown without activating it: the application being driven keeps focus.
		if (!window.isVisible()) window.showInactive()
	}
	// A whole run can finish while the page is loading. Keep only the latest view until then.
	void window
		.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pillPage())}`)
		.then(() => {
			ready = true
			push()
		})
		.catch(() => {
			if (disposed || window.isDestroyed()) return
			// Electron's load error includes the entire data URL.
			destroy()
			diagnostics?.record('renderer_load_failed', { operation: 'workingPill' })
		})
	let camera: { display: string; read: Promise<boolean>; confirmed?: boolean } | undefined
	return {
		show(shown) {
			if (disposed || window.isDestroyed()) return
			const view = brandPillView(shown)
			last = view
			const cursor = screen.getCursorScreenPoint()
			const display = screen.getDisplayNearestPoint(cursor)
			const bounds = pillPlacement(display, pillHeight(view))
			if (notch() && display.internal && process.platform === 'darwin') {
				const key = [
					display.id,
					display.bounds.x,
					display.bounds.y,
					display.bounds.width,
					display.bounds.height,
				].join('/')
				if (camera?.display !== key)
					camera = { display: key, read: readControlNotch(display).then(Boolean) }
				const current = camera
				const place = (confirmed: boolean) =>
					window.setBounds({
						...bounds,
						y: screenTaskTop(display, confirmed, bounds.y - display.workArea.y),
					})
				place(current.confirmed === true)
				if (current.confirmed === undefined)
					void current.read.then((confirmed) => {
						current.confirmed = confirmed
						if (!confirmed || !notch() || last !== view || disposed || window.isDestroyed()) return
						place(true)
					})
			} else window.setBounds(bounds)
			push()
		},
		destroy,
	}
}

function readAction(value: unknown): PillAction | undefined {
	if (typeof value !== 'object' || value === null) return undefined
	const raw = value as Record<string, unknown>
	if (raw.type === 'stop' && typeof raw.sessionId === 'string' && raw.sessionId.length <= 200)
		return { type: 'stop', sessionId: raw.sessionId }
	if (
		raw.type === 'answer' &&
		typeof raw.requestId === 'string' &&
		raw.requestId.length <= 200 &&
		(raw.choice === 'allow' ||
			raw.choice === 'once' ||
			raw.choice === 'deny' ||
			raw.choice === 'always')
	)
		return { type: 'answer', requestId: raw.requestId, choice: raw.choice }
	return undefined
}
