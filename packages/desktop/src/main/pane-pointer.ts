/**
 * Where Namzu presses on a page of the Browser pane: an arrow that glides to the place, a short ring
 * on a press and a word for what is being done. It is a small clear view of our own above the page,
 * so the page cannot see it and no picture taken of the page holds it.
 */
import type { BrowserWindow, Rectangle, WebContentsView, WebPreferences } from 'electron'

export type PointerAction =
	| { kind: 'move' | 'press' | 'drag' | 'scroll'; x: number; y: number }
	/** Writing and keys happen where the pointer last was. */
	| { kind: 'type' | 'key' }

const WORDS: Readonly<Record<PointerAction['kind'], string>> = {
	move: 'Pointing',
	press: 'Clicking',
	drag: 'Dragging',
	scroll: 'Scrolling',
	type: 'Typing',
	key: 'Pressing a key',
}

/** The view while the arrow has words beside it, and at rest, with the arrow's tip inside it. */
const WIDE = { width: 220, height: 64 }
const SMALL = { width: 48, height: 48 }
const TIP = 24
/** The longest glide, the shortest, and the longest an input waits for it. */
const GLIDE_MAX_MS = 250
const GLIDE_MIN_MS = 140
const ARRIVAL_LIMIT_MS = 600
const REST_MS = 50
const WORDS_MS = 1_000
const LINGER_MS = 10_000
const FADE_MS = 200
/** Idle this long, the arrow appears at its next place instead of travelling there. */
const JUMP_AFTER_MS = 300_000
const FRAME_MS = 16

const DOCUMENT = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none;cursor:default}
#at{position:absolute;left:24px;top:24px;opacity:0;transition:opacity 120ms ease-out}
#at.on{opacity:1}
#at.gone{opacity:0;transition:opacity 200ms ease-out}
#arrow{position:absolute;left:-3px;top:-3px;width:22px;height:22px;transform-origin:3px 3px;filter:drop-shadow(0 1px 1px #0006) drop-shadow(0 2px 3px #0002);transition:opacity 160ms,scale 160ms}
#at.rest #arrow{opacity:.55;scale:.8}
#ring{position:absolute;left:-17px;top:-17px;width:34px;height:34px;box-sizing:border-box;border-radius:50%;border:3px solid #1d8a36;background:rgba(29,138,54,.3);opacity:0}
#words{position:absolute;left:14px;top:14px;max-width:178px;height:22px;box-sizing:border-box;padding:3px 8px;border-radius:3px 10px 10px 10px;background:#176b29;color:#fff;box-shadow:0 0 0 1px rgba(255,255,255,.7);font:500 12px/16px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity 160ms}
#at.left #words{left:auto;right:6px;border-radius:10px 3px 10px 10px}
#at.rest #words{opacity:0}
@media(prefers-reduced-motion:reduce){#at,#at.gone,#arrow,#words{transition:none}}
</style>
<div id="at" aria-hidden="true"><div id="ring"></div><svg id="arrow" viewBox="0 0 22 22"><path d="M3 3C3.7 2.3 4.8 2.1 6.2 2.6L17.1 6.4C20.2 7.5 20 11.1 16.8 12L14.4 12.6Q12.9 13 12.5 14.5L11.9 17C11.1 20.2 7.5 20.3 6.4 17.1L2.6 6.2C2.1 4.8 2.3 3.7 3 3Z" fill="#060709" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg><div id="words"></div></div>`

/** What the view is told to show; run in our own document. */
const shown = (state: {
	x: number
	y: number
	words: string
	left: boolean
	lean: number
	rest: boolean
	ring: boolean
}) => `(() => {
	const at = document.getElementById('at')
	if (!at) return
	at.style.left = '${state.x}px'
	at.style.top = '${state.y}px'
	at.className = 'on${state.left ? ' left' : ''}${state.rest ? ' rest' : ''}'
	document.getElementById('words').textContent = ${JSON.stringify(state.words)}
	document.getElementById('arrow').style.rotate = '${state.lean.toFixed(1)}deg'
	if (!${state.ring} || matchMedia('(prefers-reduced-motion: reduce)').matches) return
	document.getElementById('ring').animate(
		[{ opacity: 0.95, transform: 'scale(.22)' }, { opacity: 0, transform: 'scale(1)' }],
		{ duration: 650, easing: 'ease-out' },
	)
})()`

export function pointerViewPreferences(): WebPreferences {
	return {
		nodeIntegration: false,
		contextIsolation: true,
		sandbox: true,
		backgroundThrottling: false,
		disableDialogs: true,
		focusOnNavigation: false,
	}
}

export interface PanePointerDeps {
	window: BrowserWindow
	view(): WebContentsView
	/** The person asks for less motion: the arrow appears at its place. */
	reducedMotion?: () => boolean
	now?: () => number
}

/** The page's rectangle in the window, and where its pixels are drawn in it. */
export interface PointedPage {
	contents: WebContentsView['webContents']
	bounds: Rectangle
	/** How many of the view's points one of the page's pixels takes. */
	factor: number
}

export class PanePointer {
	private view?: WebContentsView
	private ready?: Promise<void>
	private attached = false
	/** The page the pointer is over, and where on it, in the view's points. */
	private page?: PointedPage
	private at?: { x: number; y: number }
	private words = ''
	private rest = true
	private lastAt = Number.NEGATIVE_INFINITY
	private glide?: ReturnType<typeof setInterval>
	private readonly timers = new Set<ReturnType<typeof setTimeout>>()
	/** Resolves the input waiting for the arrow. */
	private arrived?: () => void

	constructor(private readonly deps: PanePointerDeps) {}

	/**
	 * Shows what Namzu does on `page`. Resolves when the arrow is at the place, so a press is sent
	 * after the person can see where; never later than the limit.
	 */
	act(page: PointedPage, action: PointerAction): Promise<void> {
		if (this.deps.window.isDestroyed()) return Promise.resolve()
		const now = (this.deps.now ?? Date.now)()
		const idle = now - this.lastAt
		this.lastAt = now
		const samePage = this.page?.contents === page.contents
		this.page = page
		const from = samePage ? this.at : undefined
		const to =
			'x' in action
				? { x: action.x * page.factor, y: action.y * page.factor }
				: // Nowhere pointed yet: it waits in the page's lower left corner.
					(from ?? { x: 18, y: Math.max(0, page.bounds.height - 35) })
		this.words = WORDS[action.kind]
		this.rest = false
		this.clearTimers()
		this.settle()
		this.attach()
		const ring = action.kind === 'press'
		const travel =
			from && idle <= JUMP_AFTER_MS && !this.deps.reducedMotion?.()
				? glideMs(Math.hypot(to.x - from.x, to.y - from.y))
				: 0
		if (!travel || !from) {
			this.at = to
			this.paint(to, 0, ring)
			this.fadeLater()
			return Promise.resolve()
		}
		// A ring still showing marks the last press; it does not travel with the arrow.
		this.run(`document.getElementById('ring')?.getAnimations().forEach((each) => each.cancel())`)
		return new Promise((resolve) => {
			let done = false
			const finish = () => {
				if (done) return
				done = true
				resolve()
			}
			this.arrived = finish
			this.later(finish, ARRIVAL_LIMIT_MS)
			const dx = to.x - from.x
			const dy = to.y - from.y
			const distance = Math.hypot(dx, dy) || 1
			// A shallow curve that goes a little past and comes back.
			const arc = Math.min(30, distance * 0.1)
			const past = Math.min(4, distance * 0.03)
			const started = (this.deps.now ?? Date.now)()
			this.glide = setInterval(() => {
				const t = Math.min(1, ((this.deps.now ?? Date.now)() - started) / travel)
				const eased = t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2
				const bend = Math.sin(Math.PI * eased) * arc
				const over = t > 0.6 ? Math.sin(Math.PI * ((t - 0.6) / 0.4)) * past : 0
				this.at = {
					x: from.x + dx * eased - (dy / distance) * bend + (dx / distance) * over,
					y: from.y + dy * eased + (dx / distance) * bend + (dy / distance) * over,
				}
				this.paint(this.at, (dx / distance) * 9 * Math.sin(Math.PI * t), false)
				if (t < 1) return
				clearInterval(this.glide)
				this.glide = undefined
				this.at = to
				this.paint(to, 0, ring)
				this.later(() => this.settle(), REST_MS)
				this.fadeLater()
			}, FRAME_MS)
		})
	}

	/** Takes the pointer off the screen, keeping its place for the next action on the same page. */
	hide(): void {
		this.clearTimers()
		this.settle()
		if (!this.attached) return
		this.attached = false
		if (this.view && !this.deps.window.isDestroyed())
			this.deps.window.contentView.removeChildView(this.view)
	}

	/** The page's rectangle moved: the arrow keeps its place on the page. */
	moved(contents: WebContentsView['webContents'], bounds: Rectangle): void {
		const page = this.page
		if (!page || page.contents !== contents || !this.attached) return
		const same = (['x', 'y', 'width', 'height'] as const).every(
			(key) => page.bounds[key] === bounds[key],
		)
		if (same) return
		this.page = { ...page, bounds }
		if (this.at) this.paint(this.at, 0, false)
	}

	dispose(): void {
		this.hide()
		const view = this.view
		this.view = undefined
		if (view && !view.webContents.isDestroyed()) view.webContents.close()
	}

	private settle(): void {
		this.arrived?.()
		this.arrived = undefined
	}

	private later(run: () => void, ms: number): void {
		const timer = setTimeout(() => {
			this.timers.delete(timer)
			run()
		}, ms)
		this.timers.add(timer)
	}

	private clearTimers(): void {
		if (this.glide) clearInterval(this.glide)
		this.glide = undefined
		for (const timer of this.timers) clearTimeout(timer)
		this.timers.clear()
	}

	private fadeLater(): void {
		// The words go first and the arrow rests small, over little of the page.
		this.later(() => {
			this.rest = true
			if (this.at) this.paint(this.at, 0, false)
		}, WORDS_MS)
		this.later(() => {
			this.run(`document.getElementById('at')?.classList.add('gone')`)
			this.later(() => this.hide(), FADE_MS)
		}, LINGER_MS)
	}

	private attach(): void {
		const view = this.make()
		if (this.attached) return
		this.attached = true
		this.deps.window.contentView.addChildView(view)
	}

	private make(): WebContentsView {
		if (this.view && !this.view.webContents.isDestroyed()) return this.view
		const view = this.deps.view()
		this.view = view
		this.attached = false
		view.setBackgroundColor('#00000000')
		const contents = view.webContents
		contents.setWindowOpenHandler(() => ({ action: 'deny' }))
		contents.on('will-navigate', (event) => event.preventDefault())
		contents.on('render-process-gone', () => this.hide())
		// The person's pointer reaches the arrow: it steps aside, and what they do goes to the page.
		contents.on('before-mouse-event', (event, mouse) => {
			// A move over an arrow at rest takes it away, so the page under it hears the pointer again.
			// While it glides, the view passing under a still pointer is not the person's move.
			if (mouse.type === 'mouseMove' && !this.glide) this.hide()
			if (mouse.type !== 'mouseDown' && mouse.type !== 'mouseUp' && mouse.type !== 'mouseWheel')
				return
			event.preventDefault()
			const page = this.page
			const at = view.getBounds()
			if (page && !page.contents.isDestroyed())
				page.contents.sendInputEvent({
					...mouse,
					x: at.x - page.bounds.x + mouse.x,
					y: at.y - page.bounds.y + mouse.y,
				} as Parameters<typeof page.contents.sendInputEvent>[0])
			// The view stays for the release of a press it took, then goes.
			if (mouse.type !== 'mouseDown') this.hide()
		})
		this.ready = contents
			.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(DOCUMENT)}`)
			.catch(() => undefined)
		return view
	}

	/** Lays the view so the arrow's tip is at `tip`, a point of the page's view. */
	private paint(tip: { x: number; y: number }, lean: number, ring: boolean): void {
		const page = this.page
		const view = this.view
		if (!page || !view || !this.attached) return
		const { bounds } = page
		const size = this.rest ? SMALL : WIDE
		const x = Math.max(0, Math.min(bounds.width - 1, tip.x))
		const y = Math.max(0, Math.min(bounds.height - 1, tip.y))
		// The words go left of the arrow where they would run off the page's right edge.
		const left = !this.rest && x - TIP + size.width > bounds.width
		const tipX = left ? size.width - TIP : TIP
		// The view takes the pointer where it lies, so it never reaches past the page: over the bar
		// above it, it would take the person's presses there.
		const wanted = { x: Math.round(x - tipX), y: Math.round(y - TIP) }
		const from = { x: Math.max(0, wanted.x), y: Math.max(0, wanted.y) }
		view.setBounds({
			x: bounds.x + from.x,
			y: bounds.y + from.y,
			width: Math.max(1, Math.min(bounds.width, wanted.x + size.width) - from.x),
			height: Math.max(1, Math.min(bounds.height, wanted.y + size.height) - from.y),
		})
		const code = shown({
			x: tipX - (from.x - wanted.x),
			y: TIP - (from.y - wanted.y),
			words: this.words,
			left,
			lean,
			rest: this.rest,
			ring,
		})
		this.run(code)
	}

	private run(code: string): void {
		const view = this.view
		if (!view) return
		void this.ready?.then(() => {
			if (this.view === view && !view.webContents.isDestroyed())
				return view.webContents.executeJavaScript(code).catch(() => undefined)
		})
	}
}

/** Fitts's time for a distance, kept inside the longest glide. */
export function glideMs(distance: number): number {
	if (distance < 1) return 0
	const fitts = 80 + 70 * Math.log2(distance / 24 + 1)
	return Math.min(GLIDE_MAX_MS, Math.max(GLIDE_MIN_MS, fitts))
}

/** What a protocol input does, as the pointer shows it; undefined when there is nothing to see. */
export function pointerAction(
	method: string,
	params: Record<string, unknown> | undefined,
): PointerAction | undefined {
	if (method === 'Input.insertText') return { kind: 'type' }
	if (method === 'Input.dispatchKeyEvent') {
		if (params?.type !== 'keyDown' && params?.type !== 'rawKeyDown') return undefined
		return { kind: typeof params.text === 'string' && params.text.length === 1 ? 'type' : 'key' }
	}
	if (method !== 'Input.dispatchMouseEvent') return undefined
	const { type, x, y } = params ?? {}
	if (typeof x !== 'number' || typeof y !== 'number') return undefined
	if (type === 'mousePressed') return { kind: 'press', x, y }
	if (type === 'mouseWheel') return { kind: 'scroll', x, y }
	if (type !== 'mouseMoved') return undefined
	return { kind: params?.buttons ? 'drag' : 'move', x, y }
}
