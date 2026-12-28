/**
 * The clear sheet over every display on which a person clicks a window or drags an area. It draws
 * no picture of the screen: what it covers is read afterwards, once it is gone.
 */

import { BrowserWindow, ipcMain, screen } from 'electron'
import { brandWords } from './brand.js'
import type { PictureWindow, Rect, ScreenDisplay, Selection } from './screen-picture.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

const DONE = 'namzu:capture-done'
const CANCEL = 'namzu:capture-cancel'
/** A drag shorter than this is a click. */
const CLICK_SLOP = 4

const SCRIPT = `
const box=document.getElementById('box'),dim=document.getElementById('dim')
let windows=[],start
window.setup=(list)=>{windows=list}
const under=(x,y)=>windows.findIndex((w)=>x>=w.x&&y>=w.y&&x<w.x+w.width&&y<w.y+w.height)
// A window that is never offered is neither outlined nor taken.
const offered=(x,y)=>{const found=windows[under(x,y)];return found&&!found.blocked?found:undefined}
const show=(rect)=>{
 box.hidden=!rect;dim.hidden=!!rect
 if(!rect)return
 box.style.left=rect.x+'px';box.style.top=rect.y+'px';box.style.width=rect.width+'px';box.style.height=rect.height+'px'
}
const dragged=(event)=>({x:Math.min(start.x,event.clientX),y:Math.min(start.y,event.clientY),
 width:Math.abs(event.clientX-start.x),height:Math.abs(event.clientY-start.y)})
const moved=(event)=>Math.abs(event.clientX-start.x)>${CLICK_SLOP}||Math.abs(event.clientY-start.y)>${CLICK_SLOP}
addEventListener('contextmenu',(event)=>{event.preventDefault();window.captureOverlay.cancel()})
addEventListener('keydown',(event)=>{if(event.key==='Escape'){event.preventDefault();window.captureOverlay.cancel()}})
addEventListener('mousedown',(event)=>{if(event.button===0)start={x:event.clientX,y:event.clientY}})
addEventListener('mousemove',(event)=>{
 if(start&&moved(event)){show(dragged(event));return}
 show(offered(event.clientX,event.clientY))
})
addEventListener('mouseleave',()=>{if(!start)show()})
addEventListener('mouseup',(event)=>{
 if(event.button!==0||!start)return
 const area=moved(event)?dragged(event):undefined
 start=undefined
 if(area){window.captureOverlay.done({rect:area});return}
 const index=under(event.clientX,event.clientY)
 if(windows[index]&&windows[index].blocked)return
 window.captureOverlay.done({window:index})
})
`

export function captureOverlayPage(known = true): string {
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Screenshot</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;cursor:crosshair;user-select:none;font:13px/18px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
#dim{position:fixed;inset:0;background:rgba(0,0,0,.22)}
#box{position:fixed;box-sizing:border-box;border:1px solid #fff;outline:1px solid rgba(0,0,0,.5);box-shadow:0 0 0 100vmax rgba(0,0,0,.22);pointer-events:none}
#dim[hidden],#box[hidden]{display:none}
p{position:fixed;left:50%;top:56px;transform:translateX(-50%);margin:0;padding:6px 12px;border-radius:999px;background:rgba(24,24,24,.9);color:#f5f5f5;white-space:nowrap;pointer-events:none}
</style></head><body>
<div id="dim"></div><div id="box" hidden></div>
<p role="status">${known ? 'Click a window or the desktop, or drag over an area' : 'Drag over an area, or click for the whole screen'} · Esc cancels</p>
<script>${SCRIPT}</script></body></html>`
}

/** What the sheet said it was over, as a rectangle of the screen. */
export function readSelection(
	value: unknown,
	display: ScreenDisplay,
	windows: readonly PictureWindow[],
): Selection | undefined {
	if (!value || typeof value !== 'object') return
	const { rect, window: index } = value as { rect?: Partial<Rect>; window?: unknown }
	const { bounds } = display
	if (rect) {
		const { x, y, width, height } = rect
		if (![x, y, width, height].every((part) => typeof part === 'number' && Number.isFinite(part)))
			return
		const left = Math.max(0, x as number)
		const top = Math.max(0, y as number)
		const wide = Math.min(bounds.width, (x as number) + (width as number)) - left
		const high = Math.min(bounds.height, (y as number) + (height as number)) - top
		if (wide < 1 || high < 1) return
		return {
			displayId: display.id,
			rect: { x: bounds.x + left, y: bounds.y + top, width: wide, height: high },
		}
	}
	if (typeof index !== 'number') return
	const window = windows[index]
	if (window?.denied) return
	// A click where no window is takes the screen.
	if (!window) return { displayId: display.id, rect: { ...bounds } }
	const left = Math.max(window.bounds.x, bounds.x)
	const top = Math.max(window.bounds.y, bounds.y)
	const right = Math.min(window.bounds.x + window.bounds.width, bounds.x + bounds.width)
	const bottom = Math.min(window.bounds.y + window.bounds.height, bounds.y + bounds.height)
	if (right <= left || bottom <= top) return
	return {
		displayId: display.id,
		rect: { x: left, y: top, width: right - left, height: bottom - top },
		app: window.app,
		window: { ...window.bounds },
	}
}

export function selectOnScreen(options: {
	displays: ScreenDisplay[]
	/** Front first. */
	windows: PictureWindow[]
	/** Whether the windows could be read at all. */
	known: boolean
	preload: string
	onError(error: unknown): void
}): Promise<Selection | 'left' | undefined> {
	const mac = process.platform === 'darwin'
	return new Promise((resolve) => {
		const sheets = new Map<BrowserWindow, { display: ScreenDisplay; windows: PictureWindow[] }>()
		let settled = false
		let lost: ReturnType<typeof setTimeout> | undefined
		const finish = (selection?: Selection | 'left') => {
			if (settled) return
			settled = true
			clearTimeout(lost)
			ipcMain.removeListener(DONE, done)
			ipcMain.removeListener(CANCEL, cancel)
			for (const sheet of sheets.keys()) if (!sheet.isDestroyed()) sheet.destroy()
			resolve(selection)
		}
		const sheetOf = (sender: Electron.WebContents) =>
			[...sheets].find(([sheet]) => !sheet.isDestroyed() && sheet.webContents === sender)?.[1]
		const done = (event: Electron.IpcMainEvent, value: unknown) => {
			const sheet = sheetOf(event.sender)
			if (sheet) finish(readSelection(value, sheet.display, sheet.windows))
		}
		const cancel = (event: Electron.IpcMainEvent) => {
			if (sheetOf(event.sender)) finish()
		}
		const fail = (error: unknown) => {
			options.onError(error)
			finish()
		}
		ipcMain.on(DONE, done)
		ipcMain.on(CANCEL, cancel)
		try {
			const pointed = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
			for (const display of options.displays) {
				const sheet = new BrowserWindow({
					...display.bounds,
					...(mac ? { type: 'panel' as const, hiddenInMissionControl: true } : {}),
					frame: false,
					transparent: true,
					hasShadow: false,
					resizable: false,
					movable: false,
					minimizable: false,
					maximizable: false,
					fullscreenable: false,
					skipTaskbar: true,
					alwaysOnTop: true,
					enableLargerThanScreen: true,
					acceptFirstMouse: true,
					show: false,
					title: brandWords('Namzu screenshot'),
					webPreferences: {
						preload: options.preload,
						contextIsolation: true,
						nodeIntegration: false,
						sandbox: true,
						webSecurity: true,
					},
				})
				const local = options.windows.map(({ bounds, denied }) => ({
					...bounds,
					x: bounds.x - display.bounds.x,
					y: bounds.y - display.bounds.y,
					...(denied ? { blocked: true } : {}),
				}))
				sheets.set(sheet, { display, windows: options.windows })
				sheet.setAlwaysOnTop(true, 'screen-saver')
				if (process.platform !== 'win32') showOnEveryDesktop(sheet)
				sheet.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
				sheet.webContents.on('will-navigate', (event) => event.preventDefault())
				sheet.webContents.on('render-process-gone', () => finish())
				sheet.on('closed', () => finish())
				// The person went to something else: the sheet must not stay over it.
				sheet.on('blur', () => {
					clearTimeout(lost)
					lost = setTimeout(() => {
						if (![...sheets.keys()].some((one) => !one.isDestroyed() && one.isFocused()))
							finish('left')
					}, 150)
				})
				sheet.once('ready-to-show', () => {
					if (settled || sheet.isDestroyed()) return
					sheet.setBounds(display.bounds)
					void sheet.webContents
						.executeJavaScript(`window.setup(${JSON.stringify(local)})`)
						.then(() => {
							if (settled || sheet.isDestroyed()) return
							sheet.showInactive()
							if (display.id === pointed) {
								sheet.show()
								sheet.focus()
							}
						})
						.catch(fail)
				})
				void sheet
					.loadURL(
						`data:text/html;charset=utf-8,${encodeURIComponent(captureOverlayPage(options.known))}`,
					)
					.catch(fail)
			}
		} catch (error) {
			fail(error)
		}
		if (sheets.size === 0) finish()
	})
}
