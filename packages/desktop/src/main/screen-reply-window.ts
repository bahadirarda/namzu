import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, type Point, type Rectangle, screen } from 'electron'
import type { MotionChoice } from '../shared/settings-protocol.js'
import { brandName } from './brand.js'
import type { DesktopDiagnosticSink } from './diagnostics.js'
import { markProtectedByDefault } from './recording/protection.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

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

/** Leave the clicked line and the bar free. Ignore a stale point on a disconnected display. */
export function actionReplyPlacement(area: Rectangle, point: Point, bar: Rectangle) {
	if (
		point.x < area.x ||
		point.x >= area.x + area.width ||
		point.y < area.y ||
		point.y >= area.y + area.height
	)
		return
	const place = replyPlacement(area, point)
	if (!place) return
	const { bounds } = place
	for (const y of [point.y + 12, point.y - bounds.height - 12]) {
		if (y < area.y || y + bounds.height > area.y + area.height) continue
		if (
			bounds.x < bar.x + bar.width &&
			bounds.x + bounds.width > bar.x &&
			y < bar.y + bar.height &&
			y + bounds.height > bar.y
		)
			continue
		return { left: place.left, bounds: { ...bounds, y }, below: y > point.y }
	}
}

/** Only geometry and appearance go in the URL. The reply travels once, as text over IPC. */
export function replyPage(
	left: boolean,
	compact: boolean,
	motion: MotionChoice,
	below?: boolean,
): string {
	return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}
body{margin:0;height:100vh;display:flex;align-items:center;flex-direction:${left ? 'row-reverse' : 'row'};
  padding:14px;overflow:hidden;background:transparent;opacity:0}
.ready{opacity:1}
output{background:white;color:#141619;border-radius:16px;
  padding:6px 12px;font:400 15px/20px system-ui,sans-serif;
  overflow-wrap:anywhere;text-wrap:pretty;
  transform-origin:${left ? 'right' : 'left'} center}
body::before{content:"";flex:none;width:20px;height:3px;margin-inline:7px;border-radius:3px;
  background:#fff;box-shadow:0 1px 4px #0004;transform-origin:${left ? 'right' : 'left'} center}
${below === undefined ? '' : `body{align-items:${below ? 'flex-start' : 'flex-end'}}body::before{display:none}`}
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
	return openReply(text, motion, place, () =>
		diagnostics.record('renderer_load_failed', { operation: 'screenReply' }),
	)
}

export function showActionReply(
	text: string,
	point: Point,
	bar: Rectangle,
	fallback: () => void,
	onDismiss?: () => void,
) {
	const anchor = { x: Math.round(point.x), y: Math.round(point.y) }
	const place = actionReplyPlacement(screen.getDisplayNearestPoint(anchor).workArea, anchor, bar)
	if (!place) return
	return openReply(text, 'system', place, fallback, onDismiss)
}

function openReply(
	text: string,
	motion: MotionChoice,
	place: { bounds: Rectangle; left: boolean; below?: boolean },
	onFailure: () => void,
	onDismiss?: () => void,
) {
	const compact = text.length > 32
	const note = new BrowserWindow({
		...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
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
	if (onDismiss)
		note.once('closed', () => {
			clearTimeout(timer)
			onDismiss()
		})
	const dismiss = () => {
		clearTimeout(timer)
		if (!note.isDestroyed()) note.destroy()
	}
	const failed = () => {
		if (!note.isDestroyed()) onFailure()
		dismiss()
	}
	try {
		note.setAlwaysOnTop(true, 'floating')
		if (process.platform !== 'linux') showOnEveryDesktop(note)
		note.setIgnoreMouseEvents(true)
		note.setContentProtection(true)
		markProtectedByDefault(note)
		note.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		note.webContents.on('will-navigate', (event) => event.preventDefault())
		const page = replyPage(place.left, compact, motion, place.below)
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
