import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, type Point, type Rectangle, screen } from 'electron'
import type { MotionChoice } from '../shared/settings-protocol.js'
import { brandName } from './brand.js'
import type { DesktopDiagnosticSink } from './diagnostics.js'
import { markProtectedByDefault } from './recording/protection.js'

/**
 * Use the pointer's display in desktop points. A computer-frame click is relative to
 * a possibly cropped image, so it cannot safely be projected onto a whole display.
 */
export function replyPlacement(area: Rectangle, pointer: Point) {
	const left = pointer.x - area.x > area.width / 2
	const room = left ? pointer.x - area.x : area.x + area.width - pointer.x
	const width = Math.min(410, room - 20)
	const height = Math.min(204, area.height)
	if (width < 280 || height < 180) return undefined
	return {
		left,
		bounds: {
			x: left ? pointer.x - width - 20 : pointer.x + 20,
			y: Math.min(area.y + area.height - height, Math.max(area.y, pointer.y - height / 2)),
			width,
			height,
		},
	}
}

/** Only geometry and appearance go in the URL. The reply travels once, as text over IPC. */
export function replyPage(left: boolean, compact: boolean, motion: MotionChoice): string {
	return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}
body{margin:0;height:100vh;display:flex;align-items:center;flex-direction:${left ? 'row-reverse' : 'row'};
  padding:14px;overflow:hidden;background:transparent;opacity:0}
.ready{opacity:1}
output{background:white;color:#141619;border-radius:1.1em;
  padding:.46em .78em;font:500 ${compact ? 16 : 20}px/1.25 system-ui,sans-serif;
  box-shadow:0 5px 16px #0002,0 1px 3px #0002;overflow-wrap:anywhere;text-wrap:pretty;
  transform-origin:${left ? 'right' : 'left'} center}
body::before{content:"";flex:none;width:20px;height:3px;margin-inline:7px;border-radius:3px;
  background:#fff;box-shadow:0 1px 4px #0004;transform-origin:${left ? 'right' : 'left'} center}
@keyframes appear{from{opacity:0;transform:scale(.86)}to{opacity:1;transform:scale(1)}}
@keyframes stroke{from{transform:scaleX(0)}}
@keyframes leave{to{opacity:0}}
${
	motion === 'reduce'
		? ''
		: `@media ${motion === 'system' ? '(prefers-reduced-motion:no-preference)' : 'all'} {
 .ready output{animation:appear 210ms cubic-bezier(.2,.9,.35,1.25) both}
 .ready::before{animation:stroke 155ms ease-out both}
 .ready{animation:leave 220ms ease-in ${compact ? 8 : 5}s forwards}
}`
}
</style></head><body><output dir="auto"></output></body></html>`
}

export function showScreenReply(
	text: string,
	motion: MotionChoice,
	diagnostics: DesktopDiagnosticSink,
) {
	const pointer = screen.getCursorScreenPoint()
	const place = replyPlacement(screen.getDisplayNearestPoint(pointer).workArea, pointer)
	if (!place) return () => {}
	const compact = text.length > 32
	const note = new BrowserWindow({
		...place.bounds,
		show: false,
		frame: false,
		transparent: true,
		resizable: false,
		focusable: false,
		skipTaskbar: true,
		hasShadow: false,
		fullscreenable: false,
		title: brandName(),
		webPreferences: {
			preload: join(dirname(fileURLToPath(import.meta.url)), '../screen-reply-preload.cjs'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true,
		},
	})
	let timer: ReturnType<typeof setTimeout> | undefined
	const dismiss = () => {
		clearTimeout(timer)
		if (!note.isDestroyed()) note.destroy()
	}
	const failed = () => {
		if (!note.isDestroyed())
			diagnostics.record('renderer_load_failed', { operation: 'screenReply' })
		dismiss()
	}
	try {
		note.setAlwaysOnTop(true, 'floating')
		note.setIgnoreMouseEvents(true)
		note.setContentProtection(true)
		markProtectedByDefault(note)
		note.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		note.webContents.on('will-navigate', (event) => event.preventDefault())
		const page = replyPage(place.left, compact, motion)
		void note
			.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
			.then(() => {
				if (note.isDestroyed()) return
				note.webContents.send('screen-reply', text)
				note.showInactive()
				timer = setTimeout(dismiss, compact ? 8400 : 5400)
				timer.unref?.()
			})
			.catch(failed)
	} catch {
		failed()
	}
	return dismiss
}
