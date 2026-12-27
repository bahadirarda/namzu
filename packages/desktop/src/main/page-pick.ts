/**
 * Picking an element of a page to send it. A clear view of our own lies over the page: it takes the
 * pointer and the keys and draws the highlight, so the page gets no event, has nothing added to it
 * and cannot call, see or change the picker.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserWindow, Input, IpcMainEvent, WebContentsView, WebPreferences } from 'electron'
import { pageElementContext } from '../shared/page-context.js'
import type { AttachmentInput } from '../shared/protocol.js'
import {
	type ImageMaker,
	type PagePointed,
	around,
	elementAt,
	pagePicture,
	pointedAt,
} from './page-read.js'

const OVERLAY = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none}
#box,#label{position:absolute;display:none;pointer-events:none;box-sizing:border-box}
#box{border:2px solid #1d8a36;border-radius:4px;background:rgba(29,138,54,.14);box-shadow:0 0 0 1px rgba(255,255,255,.7);transition:left 180ms cubic-bezier(.16,1,.3,1),top 180ms cubic-bezier(.16,1,.3,1),width 180ms cubic-bezier(.16,1,.3,1),height 180ms cubic-bezier(.16,1,.3,1)}
#label{max-width:240px;height:18px;padding:0 6px;border-radius:4px;background:#176b29;color:#fff;box-shadow:0 0 0 1px rgba(255,255,255,.7);font:500 11px/18px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(prefers-reduced-motion:reduce){#box{transition:none}}
</style>
<div id="box"></div><div id="label"></div>`

/** How long after the page moved the highlight looks again. */
const AFTER_SCROLL_MS = [40, 220]
/** How often a resting pointer looks again, for a page that moves by itself. */
const RESTING_MS = 300

export function pickOverlayPreferences(): WebPreferences {
	return {
		preload: join(dirname(fileURLToPath(import.meta.url)), '../page-pick-preload.cjs'),
		nodeIntegration: false,
		contextIsolation: true,
		sandbox: true,
		backgroundThrottling: false,
	}
}

/** The page being picked from. */
export interface PickedTab {
	sessionId: string
	tabId: string
	view: WebContentsView
	/** How many of the view's points one of the page's pixels takes. */
	factor(): number
}

export interface PagePickDeps {
	window: BrowserWindow
	overlay(): WebContentsView
	images: ImageMaker
	picked(sessionId: string, picture: AttachmentInput): void
	/** The picking is over, however it ended. */
	ended(sessionId: string): void
	/** A key the clear view has no use for goes where the page's own keys go. */
	key?(sessionId: string, event: { preventDefault(): void }, input: Input): void
}

/** Every element's picture goes by one name: a name made from the page would be the page's words. */
const ELEMENT_PICTURE_NAME = 'page-element.png'

export class PagePick {
	private target?: PickedTab
	private view?: WebContentsView
	private ready?: Promise<void>
	/** Each question to the page about the pointer; only the newest one draws. */
	private asked = 0
	private point?: { x: number; y: number }
	private choosing = false
	private resting?: ReturnType<typeof setInterval>
	private readonly later = new Set<ReturnType<typeof setTimeout>>()

	constructor(private readonly deps: PagePickDeps) {}

	/** Whether this tab is being picked from. */
	on(sessionId: string, tabId?: string): boolean {
		return this.target?.sessionId === sessionId && (!tabId || this.target.tabId === tabId)
	}

	start(target: PickedTab): void {
		this.end()
		const { window } = this.deps
		if (window.isDestroyed()) return
		const overlay = this.overlay()
		this.target = target
		this.resting = setInterval(() => {
			if (this.point && !this.choosing) void this.look(this.point.x, this.point.y)
		}, RESTING_MS)
		overlay.setBounds(target.view.getBounds())
		window.contentView.addChildView(overlay)
		void this.ready?.then(() => {
			if (this.target !== target) return
			overlay.webContents.focus()
		})
	}

	/** The page's rectangle or scale changed: the clear view goes with it and looks again. */
	follow(): void {
		if (!this.target) return
		this.view?.setBounds(this.target.view.getBounds())
		this.again()
	}

	end(): void {
		const target = this.target
		if (!target) return
		this.target = undefined
		this.point = undefined
		this.choosing = false
		this.asked++
		for (const timer of this.later) clearTimeout(timer)
		this.later.clear()
		clearInterval(this.resting)
		this.draw(undefined)
		if (this.view && !this.deps.window.isDestroyed())
			this.deps.window.contentView.removeChildView(this.view)
		this.deps.ended(target.sessionId)
	}

	dispose(): void {
		this.end()
		const view = this.view
		this.view = undefined
		if (view && !view.webContents.isDestroyed()) view.webContents.close()
	}

	private overlay(): WebContentsView {
		if (this.view && !this.view.webContents.isDestroyed()) return this.view
		const view = this.deps.overlay()
		this.view = view
		view.setBackgroundColor('#00000000')
		const contents = view.webContents
		contents.setWindowOpenHandler(() => ({ action: 'deny' }))
		contents.on('will-navigate', (event) => event.preventDefault())
		contents.on('render-process-gone', () => this.end())
		contents.on('before-input-event', (event, input) => this.key(event, input))
		const from = (event: IpcMainEvent) => this.view === view && event.sender === contents
		contents.ipc.on('page-pick-point', (event, x: unknown, y: unknown) => {
			if (from(event)) void this.look(x, y)
		})
		contents.ipc.on('page-pick-leave', (event) => {
			if (!from(event)) return
			this.point = undefined
			this.asked++
			this.draw(undefined)
		})
		contents.ipc.on(
			'page-pick-scroll',
			(event, x: unknown, y: unknown, dx: unknown, dy: unknown) => {
				if (from(event)) this.scroll(x, y, dx, dy)
			},
		)
		contents.ipc.on('page-pick-choose', (event, x: unknown, y: unknown, more: unknown) => {
			if (from(event)) void this.choose(x, y, more === true)
		})
		contents.ipc.on('page-pick-cancel', (event) => {
			if (from(event)) this.finish()
		})
		this.ready = contents
			.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY)}`)
			.catch(() => undefined)
		return view
	}

	/** The person ended it: the keyboard goes back to the app. */
	private finish(): void {
		this.end()
		if (!this.deps.window.isDestroyed()) this.deps.window.webContents.focus()
	}

	private key(event: { preventDefault(): void }, input: Input): void {
		if (input.type === 'keyDown' && input.key === 'Escape') {
			event.preventDefault()
			this.finish()
			return
		}
		if (this.target) this.deps.key?.(this.target.sessionId, event, input)
	}

	private draw(box: PagePointed | undefined): void {
		const contents = this.view?.webContents
		if (!contents || contents.isDestroyed()) return
		const factor = this.target?.factor() ?? 1
		contents.send(
			'page-pick-box',
			box && {
				x: box.x * factor,
				y: box.y * factor,
				width: box.width * factor,
				height: box.height * factor,
				label: box.label,
			},
		)
	}

	private async look(x: unknown, y: unknown): Promise<void> {
		const target = this.target
		if (!target || typeof x !== 'number' || typeof y !== 'number') return
		if (!Number.isFinite(x) || !Number.isFinite(y)) return
		this.point = { x, y }
		const asked = ++this.asked
		const factor = target.factor()
		const found = await pointedAt(target.view.webContents, x / factor, y / factor).catch(
			() => undefined,
		)
		if (asked === this.asked && this.target === target) this.draw(found)
	}

	/** The wheel is the page's: the clear view passes it on, then looks again. */
	private scroll(x: unknown, y: unknown, dx: unknown, dy: unknown): void {
		const target = this.target
		// What was clicked is being read and pictured: the page holds still under it.
		if (!target || this.choosing) return
		if (![x, y, dx, dy].every((value) => typeof value === 'number' && Number.isFinite(value)))
			return
		const contents = target.view.webContents
		if (contents.isDestroyed()) return
		contents.sendInputEvent({
			type: 'mouseWheel',
			x: Math.round(x as number),
			y: Math.round(y as number),
			deltaX: -(dx as number),
			deltaY: -(dy as number),
			hasPreciseScrollingDeltas: true,
			canScroll: true,
		})
		this.again()
	}

	/** Looks under the resting pointer again, once what moved has moved. */
	private again(): void {
		for (const timer of this.later) clearTimeout(timer)
		this.later.clear()
		for (const after of AFTER_SCROLL_MS) {
			const timer = setTimeout(() => {
				this.later.delete(timer)
				if (this.point) void this.look(this.point.x, this.point.y)
			}, after)
			this.later.add(timer)
		}
	}

	private async choose(x: unknown, y: unknown, more: boolean): Promise<void> {
		const target = this.target
		if (!target || this.choosing || typeof x !== 'number' || typeof y !== 'number') return
		if (!Number.isFinite(x) || !Number.isFinite(y)) return
		this.choosing = true
		try {
			const contents = target.view.webContents
			const factor = target.factor()
			const element = await elementAt(contents, x / factor, y / factor)
			if (!element || this.target !== target) return
			const bounds = target.view.getBounds()
			const part = around(element.box, factor, bounds)
			const bytes = await pagePicture(contents, this.deps.images, bounds, factor, part)
			// A tab that was changed or left while the page was read gets nothing sent from it.
			if (!bytes || this.target !== target) return
			this.deps.picked(target.sessionId, {
				name: ELEMENT_PICTURE_NAME,
				bytes,
				context: pageElementContext(element),
			})
			// With Shift held the person goes on picking.
			if (!more) this.finish()
		} catch {
			// A page that went away while it was read gives nothing.
		} finally {
			this.choosing = false
		}
	}
}
