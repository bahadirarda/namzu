import { BrowserWindow, type Display, screen } from 'electron'
import { type LiveDrawing, type PictureSize, liveDrawingSvg } from './live-drawing.js'
import { markProtectedByDefault } from './recording/protection.js'

/** The most drawings on screen at once. The oldest makes room for a new one. */
const MAX_DRAWINGS = 64
const LOAD_TIMEOUT_MS = 3000

const PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
svg{display:block;width:100%;height:100%}
@media (prefers-reduced-motion:no-preference){svg>g{animation:appear 140ms ease-out backwards}}
@keyframes appear{from{opacity:0}}
</style><svg id="board" xmlns="http://www.w3.org/2000/svg"></svg>`

interface Board {
	readonly window: BrowserWindow
	readonly display: number
	readonly ready: Promise<boolean>
	/** The page's own name for each drawing, by the name the model gave it or one made here. */
	readonly drawings: Map<string, string>
	next: number
	stop(): void
}

/**
 * What the live voice model writes and draws on the screen. As in the live session, a drawing stays until the
 * model clears it or the session ends, and one with the name of an earlier one takes its place. The
 * window takes no input, never has focus and is left out of the picture the model gets.
 */
export class LiveBoard {
	private board?: Board

	/** `takes` names a label shown while its words arrived. This drawing is written into it, in place:
	 * the same label with more words, or the finished one. */
	async draw(
		display: Display,
		drawing: LiveDrawing,
		picture: PictureSize,
		current: () => boolean = () => true,
		takes?: string,
	): Promise<boolean> {
		if (!current()) return false
		const markup = liveDrawingSvg(drawing, picture, display.bounds)
		if (!markup) return false
		if (this.board && this.board.display !== display.id) this.clear()
		this.board ??= this.open(display)
		const board = this.board
		if (!board || !(await board.ready)) return false
		const live = () => this.board === board && !board.window.isDestroyed()
		if (!live()) return false
		if (!current()) {
			// A label still being written can be withdrawn while other drawings wait for this board.
			if (!board.drawings.size && takes === undefined) this.clear()
			return false
		}
		const from = takes === undefined ? undefined : board.drawings.get(takes)
		const key = drawing.id === undefined ? `#${from ?? board.next}` : drawing.id
		let known = board.drawings.get(key)
		const dropped: string[] = []
		if (from !== undefined && takes !== undefined && takes !== key) {
			board.drawings.delete(takes)
			if (known) dropped.push(from)
			else {
				known = from
				board.drawings.set(key, from)
			}
		}
		const name = known ?? `d${board.next++}`
		if (!known) {
			for (const [old, element] of board.drawings) {
				if (board.drawings.size < MAX_DRAWINGS) break
				board.drawings.delete(old)
				dropped.push(element)
			}
			board.drawings.set(key, name)
		}
		const script = `(()=>{const b=document.getElementById('board');for(const d of ${JSON.stringify(dropped)})document.getElementById(d)?.remove();const m=${JSON.stringify(`<g id="${name}">${markup}</g>`)};const o=document.getElementById('${name}');if(o)${from === undefined ? 'o.outerHTML=m' : `o.innerHTML=${JSON.stringify(markup)}`};else b.insertAdjacentHTML('beforeend',m);return !!document.getElementById('${name}')})()`
		try {
			if ((await board.window.webContents.executeJavaScript(script)) !== true) return false
		} catch {
			if (live()) this.clear()
			return false
		}
		if (!live()) return false
		if (!board.window.isVisible()) {
			board.window.showInactive()
			board.window.setAlwaysOnTop(true, 'screen-saver')
		}
		return board.window.isVisible()
	}

	/** Takes one drawing away, such as a label whose command was withdrawn. */
	remove(key: string): void {
		const board = this.board
		const name = board?.drawings.get(key)
		if (!board || name === undefined) return
		board.drawings.delete(key)
		if (board.window.isDestroyed()) return
		void board.window.webContents
			.executeJavaScript(`document.getElementById(${JSON.stringify(name)})?.remove()`)
			.catch(() => {
				if (this.board === board) this.clear()
			})
	}

	clear(): void {
		const board = this.board
		if (!board) return
		this.board = undefined
		board.stop()
		screen.removeListener('display-removed', this.onDisplayChange)
		screen.removeListener('display-metrics-changed', this.onDisplayChange)
		if (!board.window.isDestroyed()) board.window.destroy()
	}

	private onDisplayChange = (_event: unknown, display: Display): void => {
		if (display.id === this.board?.display) this.clear()
	}

	private open(display: Display): Board | undefined {
		const { x, y, width, height } = display.bounds
		if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return
		let window: BrowserWindow
		try {
			window = new BrowserWindow({
				x,
				y,
				width,
				height,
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
					sandbox: true,
					webSecurity: true,
				},
			})
		} catch {
			return
		}
		window.setAlwaysOnTop(true, 'screen-saver')
		if (process.platform !== 'linux')
			window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
		window.setIgnoreMouseEvents(true)
		window.setContentProtection(true)
		markProtectedByDefault(window)
		window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		window.webContents.on('will-navigate', (event) => event.preventDefault())
		let settle!: (ready: boolean) => void
		const ready = new Promise<boolean>((resolve) => {
			settle = resolve
		})
		const timer = setTimeout(() => dismiss(), LOAD_TIMEOUT_MS)
		timer.unref?.()
		const board: Board = {
			window,
			display: display.id,
			ready,
			drawings: new Map(),
			next: 1,
			stop: () => {
				clearTimeout(timer)
				settle(false)
			},
		}
		const dismiss = () => {
			if (this.board === board) this.clear()
			else board.stop()
		}
		window.once('closed', dismiss)
		window.webContents.once('render-process-gone', dismiss)
		screen.on('display-removed', this.onDisplayChange)
		screen.on('display-metrics-changed', this.onDisplayChange)
		void window
			.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
			.then(() => {
				clearTimeout(timer)
				settle(true)
			})
			.catch(dismiss)
		return board
	}
}
