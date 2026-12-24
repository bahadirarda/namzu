import { BrowserWindow, type Display, screen } from 'electron'
import { brandName } from './brand.js'
import { glowPage } from './computer-glow-page.js'
import type { GlowSurface } from './computer-glow.js'
import type { DesktopDiagnosticSink } from './diagnostics.js'
import { markProtectedByDefault } from './recording/protection.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

/** How long a window outlives `off`, so the fade-out (320 ms) plays. */
const FADE_OUT_GRACE_MS = 450

/** A window covering one display, click-through and never focused. */
function makeWindow(display: Display): BrowserWindow {
	const b = display.bounds
	const window = new BrowserWindow({
		...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
		show: false,
		x: b.x,
		y: b.y,
		width: b.width,
		height: b.height,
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
		title: `${brandName()} glow`,
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true,
		},
	})
	window.setAlwaysOnTop(true, 'screen-saver')
	if (process.platform !== 'linux') showOnEveryDesktop(window)
	// Clicks go through to what is under it, and it never takes focus.
	window.setIgnoreMouseEvents(true, { forward: true })
	// Left out of screenshots and recordings where the system offers it (Windows 10 2004 and later,
	// macOS). Linux has no such call, which is why the glow is only a thin ring there.
	window.setContentProtection(true)
	markProtectedByDefault(window)
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	window.webContents.on('will-navigate', (event) => event.preventDefault())
	return window
}

/**
 * One glow window per display, rebuilt when displays come and go. macOS has the window level and
 * content protection it needs; Linux cannot keep a window out of a screenshot, so there it draws only
 * the ring.
 */
export function createGlowSurface(diagnostics?: DesktopDiagnosticSink): GlowSurface {
	const ringOnly = process.platform === 'linux'
	let waiting = false
	let on = false
	let windows: { window: BrowserWindow; ready: boolean }[] = []
	const tell = (script: string): void => {
		for (const w of windows)
			if (w.ready && !w.window.isDestroyed())
				void w.window.webContents.executeJavaScript(script).catch(() => undefined)
	}
	const build = (): void => {
		for (const w of windows) if (!w.window.isDestroyed()) w.window.destroy()
		const url = `data:text/html;charset=utf-8,${encodeURIComponent(glowPage(ringOnly))}`
		windows = screen
			.getAllDisplays()
			.map((display) => ({ window: makeWindow(display), ready: false }))
		for (const w of windows)
			void w.window
				.loadURL(url)
				.then(() => {
					if (w.window.isDestroyed()) return
					w.ready = true
					w.window.showInactive()
					void w.window.webContents
						.executeJavaScript(`__glow.on(${waiting})`)
						.catch(() => undefined)
				})
				.catch(() => {
					if (w.window.isDestroyed()) return
					w.window.destroy()
					diagnostics?.record('renderer_load_failed', { operation: 'computerGlow' })
				})
	}
	const rebuild = (): void => {
		if (on) build()
	}
	screen.on('display-added', rebuild)
	screen.on('display-removed', rebuild)
	screen.on('display-metrics-changed', rebuild)
	return {
		on(next) {
			waiting = next
			if (!on) {
				on = true
				build()
			} else tell(`__glow.on(${next})`)
		},
		off() {
			on = false
			screen.removeListener('display-added', rebuild)
			screen.removeListener('display-removed', rebuild)
			screen.removeListener('display-metrics-changed', rebuild)
			tell('__glow.off()')
			const closing = windows
			windows = []
			// An unfinished page has nothing to fade out and must never appear after the run.
			for (const w of closing) if (!w.ready && !w.window.isDestroyed()) w.window.destroy()
			const timer = setTimeout(() => {
				for (const w of closing) if (!w.window.isDestroyed()) w.window.destroy()
			}, FADE_OUT_GRACE_MS)
			timer.unref?.()
		},
	}
}
