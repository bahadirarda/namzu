import { BrowserWindow, type Display, screen, systemPreferences } from 'electron'
import {
	CLOSE_PAGE,
	CONTROLS_PAGE,
	CONTROL_SIZE,
	ERASE_PAGE,
	INK_SCRIPT,
	boardPage,
} from './live-board-pages.js'
import {
	type DrawingPlace,
	type LiveDrawing,
	type PictureSize,
	drawingPlace,
	liveDrawingSvg,
} from './live-drawing.js'
import type { InkOp } from './live-ink.js'
import { markProtectedByDefault } from './recording/protection.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'

/** The most drawings on screen at once. The oldest makes room for a new one. */
const MAX_DRAWINGS = 64
const LOAD_TIMEOUT_MS = 3000
/** How long one batch of ink may take to be drawn before it counts as not shown. */
const INK_TIMEOUT_MS = 15_000
/** How long a drawing takes to leave. No command names a time for it. */
const LEAVE_MS = 260
/** How often the person's pointer is read while there is a panel to act on, and while one is dragged. */
const HOVER_MS = 80
const DRAG_MS = 16
/** A panel moves once the pointer has gone this far. */
const DRAG_FROM = 3
/** A release that never arrives does not leave a panel stuck to the pointer. */
const MAX_DRAG_MS = 30_000
/** How near a drawing, in points, the person's pointer counts as on it. */
const NEAR = 6
/** A button inside its own window. */
const ON_BUTTON = { x: 0, y: 0, width: CONTROL_SIZE, height: CONTROL_SIZE }
/** A close mark that is up stays while the pointer is this near it. */
const MARK_REACH = 3
/** How far up and left of the first point painted of ink its close mark is centred. */
const INK_MARK_OUT = 10
/** The close mark of ink is centred at least this far inside the screen's usable part. */
const INK_MARK_MARGIN = 22
/** Where the 45 degree point of a rounded corner lies, in radii from the corner along each side. */
const ON_THE_ARC = 1 - Math.SQRT1_2

/** What the person did with a panel or a drawing. A place is in pixels of the picture it was drawn on. */
export type PanelChange =
	| {
			readonly kind: 'closed'
			/** The names of the drawings that went: the panel and what was on it. */
			readonly keys: readonly string[]
	  }
	| {
			readonly kind: 'erased'
			/** The name of the drawing that went. Ink has none. */
			readonly keys: readonly string[]
	  }
	| {
			readonly kind: 'moved'
			readonly from: readonly [number, number]
			readonly to: readonly [number, number]
	  }

interface Point {
	x: number
	y: number
}
interface Rect extends Point {
	width: number
	height: number
}

const inside = (point: Point, rect: Rect) =>
	point.x >= rect.x &&
	point.y >= rect.y &&
	point.x < rect.x + rect.width &&
	point.y < rect.y + rect.height

const sameRect = (a: Rect, b: Rect) =>
	a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

const grown = (rect: Rect, by: number): Rect => ({
	x: rect.x - by,
	y: rect.y - by,
	width: rect.width + 2 * by,
	height: rect.height + 2 * by,
})

/** The window of a close mark centred here. */
const markAt = (x: number, y: number): Rect => ({
	x: Math.round(x - CONTROL_SIZE / 2),
	y: Math.round(y - CONTROL_SIZE / 2),
	width: CONTROL_SIZE,
	height: CONTROL_SIZE,
})

/** A panel's close mark is centred on its top left corner, where the arc is at 45 degrees. So a part
 * of it stands out beyond the panel. All of it stays inside the usable part of the screen, also for a
 * panel that reaches past an edge. */
function panelMark(origin: Point, area: Rect, frame: Rect, radius: number): Rect {
	const inset = radius * ON_THE_ARC
	const mark = markAt(origin.x + frame.x + inset, origin.y + frame.y + inset)
	const within = (at: number, start: number, size: number) =>
		Math.max(start, Math.min(at, start + size - CONTROL_SIZE))
	return {
		...mark,
		x: within(mark.x, area.x, area.width),
		y: within(mark.y, area.y, area.height),
	}
}

/** Ink's close mark stands up and left of the point painted nearest its top left corner, and stays
 * inside the usable part of the screen. */
function inkMark(origin: Point, area: Rect, painted: Point): Rect {
	const within = (at: number, start: number, size: number) =>
		Math.max(start + INK_MARK_MARGIN, Math.min(at, start + size - INK_MARK_MARGIN))
	return markAt(
		within(origin.x + painted.x - INK_MARK_OUT, area.x, area.width),
		within(origin.y + painted.y - INK_MARK_OUT, area.y, area.height),
	)
}

/** A close button that is up, and the panel or drawing it closes. */
interface Mark {
	readonly at: Rect
	readonly of: string | Thing
}

/** A panel or a label: what the person can close or move. In points of the display. */
interface Item {
	readonly name: string
	readonly place: DrawingPlace
	/** Picture pixels for one point, to say where a moved panel now is. */
	readonly scale: Point
	/** How far the person moved it. It stays there when the same name is drawn again. */
	offset: Point
	/** The count of changes when this was last drawn or moved. */
	revision: number
}

/** A drawing the person can erase by itself: everything on the board that is not a panel. */
interface Thing {
	/** Its name. Ink has none, but the page's number for it. */
	readonly key?: string
	readonly ink?: number
	/** In points of the display. */
	readonly rect: Rect
	/** The count of changes when this was last drawn. */
	readonly revision: number
	/** The rectangles ink is painted in, each left, top, right and bottom. Without them all of `rect` is. */
	parts?: readonly (readonly number[])[]
	/** The point of ink painted nearest its top left corner. Without it, that corner. */
	painted?: Point
}

/** How far a point is from what is painted of a drawing. */
function paintGap({ parts }: Thing, at: Point): number {
	if (!parts?.length) return 0
	return parts.reduce(
		(least, [left = 0, top = 0, right = 0, bottom = 0]) =>
			Math.min(
				least,
				Math.hypot(Math.max(left - at.x, 0, at.x - right), Math.max(top - at.y, 0, at.y - bottom)),
			),
		Number.POSITIVE_INFINITY,
	)
}

/** The window of the button that erases one drawing. */
interface Eraser {
	readonly window: BrowserWindow
	/** The drawing it erases, while it is shown. */
	thing?: Thing
	/** Where it lies, in points of the screen. */
	at?: Rect
	pressed?: boolean
}

/** The window of the close button of a panel. */
interface Closer {
	readonly window: BrowserWindow
	/** Where it lies, in points of the screen, while it is shown. */
	at?: Rect
	/** Its page is there: a button that is not drawn yet cannot have been aimed at. */
	drawn?: true
	/** The person's button is down on it. `close`: letting go on it closes the panel. */
	pressed?: 'close' | 'other'
}

interface Board {
	readonly window: BrowserWindow
	readonly display: number
	readonly origin: Point
	readonly size: PictureSize
	/** The part of the display no system bar covers, in points of the screen. */
	readonly usable: Rect
	readonly ready: Promise<boolean>
	/** Told once when the window is let go of. Each takes itself out when it no longer waits. */
	readonly closing: Set<() => void>
	/** The page's own name for each drawing, by the name the model gave it or one made here. */
	readonly drawings: Map<string, string>
	/** The count of changes when each name was last drawn, also while the page has yet to draw it. */
	readonly asked: Map<string, number>
	readonly items: Map<string, Item>
	/** Where each drawing that is not a panel lies, by its name, once the page has said. */
	readonly things: Map<string, Thing>
	/** The drawings of ink, as the page last told them. */
	inkAreas: readonly Thing[]
	/** Where panels that are being replaced are still seen, each until the page has drawn what takes
	 * its place. */
	readonly replaced: Set<Replaced>
	next: number
	inkScript?: true
	/** Ink has been put on it. */
	inked?: true
	stop(): void
}

interface Replaced {
	/** The panel's name. */
	readonly key: string
	readonly frame: Rect
	/** What its own window is known by, beside the one over where the panel goes. */
	readonly window: string
}

/** The window over one panel. It takes the person's presses for as long as the panel is shown, so
 * that none reaches what lies beneath. */
interface Controls {
	readonly window: BrowserWindow
	readonly key: string
	/** Where it lies, in points of the screen. */
	at?: Rect
	pressed?: 'handle' | 'other'
}

interface Drag {
	readonly from: Point
	/** What moves, and how far each had been moved before. */
	readonly moving: Map<string, Point>
	readonly key: string
	readonly timer: ReturnType<typeof setInterval>
	readonly until: number
	moved: boolean
}

const WINDOW = {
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
} as const

const webPreferences = () => ({
	partition: 'control-ink',
	contextIsolation: true,
	nodeIntegration: false,
	sandbox: true,
	webSecurity: true,
	backgroundThrottling: false,
})

/** Above other apps, on every desktop, left out of pictures, and able to open nothing. */
function overlay(window: BrowserWindow, level: number): void {
	window.setAlwaysOnTop(true, 'screen-saver', level)
	if (process.platform !== 'linux') showOnEveryDesktop(window)
	window.setContentProtection(true)
	markProtectedByDefault(window)
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	window.webContents.on('will-navigate', (event) => event.preventDefault())
}

const page = (html: string) => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`

function accent(): string {
	try {
		const color = systemPreferences.getAccentColor()
		if (typeof color === 'string' && /^[0-9a-f]{6}(?:[0-9a-f]{2})?$/iu.test(color))
			return `#${color}`
	} catch {
		// The system names none here.
	}
	return '#007aff'
}

function reducedMotion(): boolean {
	try {
		return systemPreferences.getAnimationSettings().prefersReducedMotion
	} catch {
		return false
	}
}

const offsetStyle = (offset?: Point) =>
	offset && (offset.x || offset.y) ? `${offset.x}px ${offset.y}px` : ''

/** Whether a drawing shows words still arriving. Only such a name holds a slash. */
function arriving(key: string): boolean {
	return key.startsWith('preview/')
}

/**
 * What the live voice model writes and draws on the screen. A drawing stays until the
 * model clears it or the session ends, and one with the name of an earlier one takes its place. The
 * drawing window takes no input, never has focus and is left out of the picture the model gets. Only
 * a panel takes the person's pointer: a window of its own over each one lets them drag it from
 * anywhere on it, so that nothing of a press reaches what lies beneath, and while their pointer is on
 * it its close button stands on its top left corner. Any other drawing has a button at its corner
 * while their pointer is on it, which erases that one. Each button's window is no larger than the
 * button, so that neither takes a press from what lies around it.
 */
export class LiveBoard {
	private board?: Board
	/** Numbers each place a replaced panel is still seen at. */
	private replacements = 0
	/** Windows whose drawings are still fading out. */
	private readonly leaving = new Set<BrowserWindow>()
	/** By the panel's name. */
	private readonly controls = new Map<string, Controls>()
	/** The panel whose close button is shown. */
	private hovered?: Controls
	private closer?: Closer
	private eraser?: Eraser
	private drag?: Drag
	private hover?: ReturnType<typeof setInterval>
	private revision = 0
	/** The count of changes when the model's pointer was last placed. */
	private pointed = 0
	/** Where a close button was just used by the model, until its pointer is placed again. */
	private used?: Rect
	/** The close buttons that were up when the model's pointer was last placed. */
	private seen: readonly Mark[] = []

	constructor(
		private readonly changed?: (change: PanelChange) => void,
		/** The person's button went down on a panel of this board, or came up again. */
		private readonly pressed?: (down: boolean) => void,
	) {}

	/** Whether anything is on the screen. */
	get drawn(): boolean {
		return !!this.board && (this.board.drawings.size > 0 || !!this.board.inked)
	}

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
			if (!board.drawings.size && !board.inked && takes === undefined) this.clear()
			return false
		}
		const from = takes === undefined ? undefined : board.drawings.get(takes)
		const key = drawing.id === undefined ? `#${from ?? board.next}` : drawing.id
		let known = board.drawings.get(key)
		const added = !board.drawings.has(key)
		const dropped: string[] = []
		/** What this drawing takes the place of, by its name. */
		const going: [string, Item][] = []
		let taken: Item | undefined
		if (from !== undefined && takes !== undefined && takes !== key) {
			board.drawings.delete(takes)
			taken = board.items.get(takes)
			if (taken) going.push([takes, taken])
			// A drag under way goes on with the label under its new name.
			const dragged = this.drag?.moving.get(takes)
			if (dragged) {
				this.drag?.moving.delete(takes)
				this.drag?.moving.set(key, dragged)
			}
			board.items.delete(takes)
			board.things.delete(takes)
			if (known) dropped.push(from)
			else {
				known = from
				board.drawings.set(key, from)
			}
		}
		const name = known ?? `d${board.next++}`
		if (!known) board.drawings.set(key, name)
		board.asked.set(key, ++this.revision)
		// An old drawing makes room only for one that stays: words still arriving may yet be withdrawn.
		if (added && !arriving(key)) {
			const staying = [...board.drawings].filter(([other]) => other !== key && !arriving(other))
			for (const [old, element] of staying.slice(
				0,
				Math.max(0, staying.length + 1 - MAX_DRAWINGS),
			)) {
				board.drawings.delete(old)
				const oldest = board.items.get(old)
				if (oldest) going.push([old, oldest])
				board.items.delete(old)
				board.things.delete(old)
				dropped.push(element)
			}
		}
		const place = drawingPlace(drawing, picture, display.bounds)
		const before = board.items.get(key)
		// A finished label stays where the person moved it while its words arrived.
		const stood = before ?? taken
		const offset = stood && stood.place.kind === place?.kind ? stood.offset : { x: 0, y: 0 }
		if (before) going.push([key, before])
		// A panel there now stays seen until the page has drawn what comes, and protected as long: each
		// place on its own, so that what lies between them stays the app's.
		const held = going.flatMap(([at, item]) => {
			if (item.place.kind !== 'platter') return []
			const window = `${at}\u0000${++this.replacements}`
			const entry: Replaced = { key: at, frame: this.rect(item), window }
			board.replaced.add(entry)
			return [entry]
		})
		if (place)
			board.items.set(key, {
				name,
				place,
				scale: {
					x: picture.width / display.bounds.width,
					y: picture.height / display.bounds.height,
				},
				offset,
				revision: ++this.revision,
			})
		else board.items.delete(key)
		const layer = drawing.kind === 'platter' ? 'panels' : 'board'
		const script = `(()=>{const b=document.getElementById('${layer}');for(const d of ${JSON.stringify(dropped)})document.getElementById(d)?.remove();const m=${JSON.stringify(`<g id="${name}">${markup}</g>`)};const o=document.getElementById('${name}');if(o){if(o.parentNode!==b)b.appendChild(o);o.innerHTML=${JSON.stringify(markup)}}else b.insertAdjacentHTML('beforeend',m);const e=document.getElementById('${name}');if(e?.style)e.style.translate='${offsetStyle(offset)}';const r=e?.getBoundingClientRect?.();return r?[r.x,r.y,r.width,r.height]:!!e})()`
		// What takes a press is there before the panel is seen, and a panel that cannot have it is not.
		this.watch()
		const item = board.items.get(key)
		if (item?.place.kind === 'platter' && !this.placeControls(board, key, this.rect(item))) {
			this.remove(key)
			return false
		}
		let placed: unknown
		try {
			placed = await board.window.webContents.executeJavaScript(script)
			if (placed !== true && !Array.isArray(placed)) return false
		} catch {
			if (live()) this.clear()
			return false
		} finally {
			// What it replaced is off the page: the protection goes to where the panels are now.
			for (const entry of held) board.replaced.delete(entry)
		}
		if (!live()) return false
		const rect = item?.place.kind === 'platter' ? undefined : rectOf(placed)
		if (rect && board.drawings.has(key))
			board.things.set(key, { key, rect, revision: ++this.revision })
		else board.things.delete(key)
		this.show(board)
		this.watch()
		return board.window.isVisible()
	}

	/** Puts ink on the board, after what was put there before. True once it is all drawn. */
	async ink(
		display: Display,
		ops: readonly InkOp[],
		current: () => boolean = () => true,
	): Promise<boolean> {
		if (!ops.length) return true
		if (!current()) return false
		// What is taken back is taken from where it is: that opens no board and leaves this one.
		const dropping = ops.every((op) => op.kind === 'drop')
		if (dropping && !this.board) return true
		if (!dropping && this.board && this.board.display !== display.id) this.clear()
		this.board ??= this.open(display)
		const board = this.board
		if (!board || !(await board.ready)) return false
		const live = () => this.board === board && !board.window.isDestroyed()
		if (!live() || !current()) return false
		// Strokes are drawn over time, which a window that is not shown would not keep.
		this.show(board)
		let timer: ReturnType<typeof setTimeout> | undefined
		let end: (() => void) | undefined
		try {
			const contents = board.window.webContents
			if (!board.inkScript) {
				board.inkScript = true
				void contents.executeJavaScript(INK_SCRIPT).catch(() => {})
			}
			if (!dropping) board.inked = true
			// A promise of this batch's own: one the board kept would hold a reaction for every batch.
			const gone = new Promise<false>((resolve) => {
				end = () => resolve(false)
				board.closing.add(end)
				timer = setTimeout(end, INK_TIMEOUT_MS)
				timer.unref?.()
			})
			const done = await Promise.race([
				contents.executeJavaScript(`window.__ink(${JSON.stringify(ops)})`),
				gone,
			])
			this.takeInk(board, done)
			return (done === true || Array.isArray(done)) && live() && board.window.isVisible()
		} catch {
			if (live()) this.clear()
			return false
		} finally {
			clearTimeout(timer)
			if (end) board.closing.delete(end)
		}
	}

	/** Ends the strokes still being drawn. What is on the board stays. */
	stopInk(): void {
		const board = this.board
		if (!board?.inkScript || board.window.isDestroyed()) return
		void board.window.webContents
			.executeJavaScript('window.__stopInk?.()')
			.then((areas) => this.takeInk(board, areas))
			.catch(() => {})
	}

	/** The drawings of ink there are now, as the page answers: each its number and rectangle. */
	private takeInk(board: Board, answer: unknown): void {
		if (this.board !== board || !Array.isArray(answer)) return
		board.inkAreas = answer.flatMap((area): Thing[] => {
			if (!Array.isArray(area)) return []
			const [ink, left, top, right, bottom] = area as number[]
			const parts: unknown = area[5]
			const rect = rectOf([left, top, Number(right) - Number(left), Number(bottom) - Number(top)])
			if (!rect || ink === undefined) return []
			// One that has not changed is the same drawing still.
			const same = board.inkAreas.find((old) => old.ink === ink && sameRect(old.rect, rect))
			const thing: Thing = same ?? { ink, rect, revision: ++this.revision }
			thing.parts = Array.isArray(parts) ? (parts as number[][]) : undefined
			const painted: unknown = area[6]
			thing.painted =
				Array.isArray(painted) && painted.length === 2 && painted.every(Number.isFinite)
					? { x: painted[0] as number, y: painted[1] as number }
					: undefined
			return [thing]
		})
		this.watch()
	}

	/** A way to take away later the drawing that has this name now: one drawn again since stays. */
	standing(key: string): (() => void) | undefined {
		const board = this.board
		if (!board?.drawings.has(key)) return
		const asked = board.asked.get(key)
		return () => {
			if (this.board === board && board.asked.get(key) === asked) this.remove(key)
		}
	}

	/** Takes one drawing away, such as a label whose command was withdrawn. */
	remove(key: string): void {
		const board = this.board
		const name = board?.drawings.get(key)
		if (!board || name === undefined) return
		board.drawings.delete(key)
		board.items.delete(key)
		board.things.delete(key)
		this.forgetReplaced(board, key)
		this.watch()
		if (board.window.isDestroyed()) return
		void board.window.webContents
			.executeJavaScript(`document.getElementById(${JSON.stringify(name)})?.remove()`)
			.catch(() => {
				if (this.board === board) this.clear()
			})
	}

	/** Takes everything away, at once unless `animate` asks for the drawings to fade out, as when the
	 * model clears them. */
	clear(options?: { readonly animate?: boolean }): void {
		if (!options?.animate) {
			for (const window of this.leaving) if (!window.isDestroyed()) window.destroy()
			this.leaving.clear()
		}
		const board = this.board
		if (!board) return
		this.board = undefined
		const { window } = board
		const fades =
			!!options?.animate && !window.isDestroyed() && window.isVisible() && !reducedMotion()
		let faded = () => {}
		// The controls of its panels stay until the board that still shows them is gone.
		this.unwatch(
			fades
				? new Promise<void>((resolve) => {
						faded = resolve
					})
				: undefined,
		)
		board.stop()
		screen.removeListener('display-removed', this.onDisplayChange)
		screen.removeListener('display-metrics-changed', this.onDisplayChange)
		if (window.isDestroyed()) return
		if (!fades) {
			window.destroy()
			return
		}
		this.leaving.add(window)
		const gone = () => {
			this.leaving.delete(window)
			if (!window.isDestroyed()) window.destroy()
			faded()
		}
		void window.webContents
			.executeJavaScript(`window.__stopInk?.();document.body.classList.add('leaving')`)
			.catch(gone)
		setTimeout(gone, LEAVE_MS).unref?.()
	}

	/** The model's pointer was placed: what is under it now is what its next click is meant for. */
	point(): void {
		this.pointed = this.revision
		this.used = undefined
		this.seen = this.marks()
	}

	/** The close buttons that are up, the one that lies on top first. */
	private marks(): readonly Mark[] {
		const { eraser, closer, hovered } = this
		return [
			...(eraser?.thing && eraser.at ? [{ at: eraser.at, of: eraser.thing }] : []),
			...(closer?.at && hovered ? [{ at: closer.at, of: hovered.key }] : []),
		]
	}

	/**
	 * A click of the model's at a point of the screen. Undefined where no control is, so that the
	 * click goes to what lies under the drawings. On a control it never does: a plain left click on
	 * the close button closes the panel or erases the drawing, and anything else is refused. `changed`
	 * says it is not the one the model looked at.
	 */
	press(at: Point, plain: boolean): 'closed' | 'erased' | 'refused' | 'changed' | undefined {
		if (this.used && inside(at, this.used)) return 'changed'
		// A button comes and goes with the person's pointer: one that did so at this place since the model
		// looked would send its click to something else than it meant.
		const under = (marks: readonly Mark[]) => marks.find((mark) => inside(at, mark.at))?.of
		if (under(this.seen) !== under(this.marks())) return 'changed'
		// The button of a drawing lies over everything else.
		const eraser = this.eraser
		if (eraser?.thing && eraser.at && inside(at, eraser.at)) {
			const { thing, at: button } = eraser
			if (!this.there(thing) || thing.revision > this.pointed) return 'changed'
			if (!plain) return 'refused'
			this.erase(thing)
			this.used = button
			return 'erased'
		}
		// A panel on its way to being another one is not the one the model looked at.
		for (const { frame } of this.board?.replaced ?? []) if (inside(at, frame)) return 'changed'
		const key = this.hovered?.key
		const close = this.closer?.at
		if (key === undefined || !close || !inside(at, close)) return
		const item = this.board?.items.get(key)
		if (!item || item.revision > this.pointed) return 'changed'
		if (!plain) return 'refused'
		this.close(key)
		this.used = close
		return 'closed'
	}

	private show(board: Board) {
		if (board.window.isVisible()) return
		board.window.showInactive()
		board.window.setAlwaysOnTop(true, 'screen-saver')
	}

	private rect(item: Item): Rect {
		const { place, offset } = item
		return {
			x: place.x + offset.x,
			y: place.y + offset.y,
			width: place.kind === 'platter' ? place.width : 0,
			height: place.kind === 'platter' ? place.height : 0,
		}
	}

	private forgetReplaced(board: Board, key: string): void {
		for (const entry of board.replaced) if (entry.key === key) board.replaced.delete(entry)
	}

	/** A panel and every label placed inside it. */
	private group(board: Board, key: string): [string, Item][] {
		const panel = board.items.get(key)
		if (!panel) return []
		const frame = this.rect(panel)
		return [...board.items].filter(
			([other, item]) =>
				other === key || (item.place.kind === 'label' && inside(this.rect(item), frame)),
		)
	}

	/** Returns the names of the drawings that went. */
	private close(key: string): readonly string[] {
		const board = this.board
		if (!board || board.window.isDestroyed()) return []
		const names: string[] = []
		const keys: string[] = []
		for (const [other, item] of this.group(board, key)) {
			names.push(item.name)
			keys.push(other)
			board.items.delete(other)
			board.drawings.delete(other)
			board.things.delete(other)
			this.forgetReplaced(board, other)
		}
		this.revision++
		this.watch(this.fadeOut(board, names))
		return keys
	}

	/** Takes these elements off the page, fading. Settles once they are no longer on it. */
	private fadeOut(board: Board, names: readonly string[]): Promise<unknown> {
		// Their names are let go of at once, so that a new drawing does not land in one that leaves.
		const script = `new Promise(done=>{const still=matchMedia('(prefers-reduced-motion:reduce)').matches;const all=${JSON.stringify(names)}.map(n=>document.getElementById(n)).filter(e=>e);for(const e of all){e.removeAttribute('id');e.classList.add('leaving')}setTimeout(()=>{for(const e of all)e.remove();done(true)},still?0:${LEAVE_MS})})`
		const faded = board.window.webContents.executeJavaScript(script)
		void faded.catch(() => {
			if (this.board === board) this.clear()
		})
		return faded
	}

	/** Takes one drawing away, as the person asked with its button. Returns its name, if it has one. */
	private erase(thing: Thing): readonly string[] {
		const board = this.board
		if (!board || board.window.isDestroyed()) return []
		this.hideEraser()
		this.revision++
		const { key } = thing
		if (key === undefined) {
			board.inkAreas = board.inkAreas.filter((ink) => ink !== thing)
			void board.window.webContents
				.executeJavaScript(`window.__eraseInk?.(${thing.ink})`)
				.then((areas) => {
					this.takeInk(board, areas)
					if (Array.isArray(areas) && !areas.length) board.inked = undefined
				})
				.catch(() => {
					if (this.board === board) this.clear()
				})
			this.watch()
			return []
		}
		const name = board.drawings.get(key)
		board.drawings.delete(key)
		board.items.delete(key)
		board.things.delete(key)
		if (name !== undefined) void this.fadeOut(board, [name])
		this.watch()
		return [key]
	}

	/** Whether this is still a drawing on the board, as it was. */
	private there(thing: Thing): boolean {
		const board = this.board
		if (!board) return false
		return thing.key === undefined
			? board.inkAreas.includes(thing)
			: board.things.get(thing.key) === thing
	}

	/** The drawings that have a button of their own: what lies on a panel goes with the panel. */
	private erasable(board: Board): Thing[] {
		const panels = [...board.items.values()].filter((item) => item.place.kind === 'platter')
		return [...board.things.values(), ...board.inkAreas].filter((thing) => {
			const item = thing.key === undefined ? undefined : board.items.get(thing.key)
			return !(item && panels.some((panel) => inside(this.rect(item), this.rect(panel))))
		})
	}

	/** Puts the button at the corner of the drawing the pointer is on: the one painted nearest to it,
	 * and the smallest where several are as near. */
	private followDrawings(board: Board, cursor: Point): void {
		const shown = this.eraser
		// On the button itself it stays, whatever else lies there.
		if (shown?.thing && shown.at && this.there(shown.thing) && inside(cursor, shown.at)) return
		const local = { x: cursor.x - board.origin.x, y: cursor.y - board.origin.y }
		const near = this.erasable(board)
			.filter(({ rect }) =>
				inside(local, {
					x: rect.x - NEAR,
					y: rect.y - NEAR,
					width: rect.width + 2 * NEAR,
					height: rect.height + 2 * NEAR,
				}),
			)
			.map((thing) => ({ thing, gap: Math.max(0, paintGap(thing, local) - NEAR) }))
			.sort(
				(a, b) =>
					a.gap - b.gap ||
					a.thing.rect.width * a.thing.rect.height - b.thing.rect.width * b.thing.rect.height,
			)
		const [best] = near
		// Off every line, the button that is up stays, so that the way to its corner does not lose it.
		let kept = best?.gap ? near.find(({ thing }) => thing === shown?.thing)?.thing : undefined
		// The button of ink can stand away from it, as at an edge of the screen: it stays on the way there.
		if (!kept && (!best || best.gap) && this.onTheWay(board, cursor)) kept = shown?.thing
		const over = kept ?? best?.thing
		if (over) this.showEraser(board, over)
		else this.hideEraser()
	}

	/** Whether the pointer is by the button that is up for ink, or between it and the ink. */
	private onTheWay(board: Board, cursor: Point): boolean {
		const { thing, at } = this.eraser ?? {}
		if (!thing || thing.ink === undefined || !at || !this.there(thing)) return false
		const painted = thing.painted ?? thing.rect
		const x = board.origin.x + painted.x
		const y = board.origin.y + painted.y
		const left = Math.min(at.x, x)
		const top = Math.min(at.y, y)
		const way = {
			x: left,
			y: top,
			width: Math.max(at.x + at.width, x) - left,
			height: Math.max(at.y + at.height, y) - top,
		}
		return inside(cursor, grown(way, MARK_REACH))
	}

	private showEraser(board: Board, thing: Thing): void {
		const eraser = this.eraser ?? this.openEraser()
		if (!eraser || eraser.window.isDestroyed()) return
		const corner = (from: number, origin: number, room: number) =>
			origin +
			Math.max(0, Math.min(Math.round(from - NEAR - CONTROL_SIZE / 2), room - CONTROL_SIZE))
		const at =
			thing.ink === undefined
				? {
						x: corner(thing.rect.x, board.origin.x, board.size.width),
						y: corner(thing.rect.y, board.origin.y, board.size.height),
						width: CONTROL_SIZE,
						height: CONTROL_SIZE,
					}
				: inkMark(board.origin, board.usable, thing.painted ?? thing.rect)
		eraser.thing = thing
		if (!eraser.at || !sameRect(eraser.at, at)) {
			eraser.at = at
			eraser.window.setBounds(at)
		}
		if (!eraser.window.isVisible()) eraser.window.showInactive()
	}

	private hideEraser(): void {
		const eraser = this.eraser
		if (!eraser?.thing) return
		eraser.thing = undefined
		if (eraser.pressed) this.pressed?.(false)
		eraser.pressed = undefined
		if (!eraser.window.isDestroyed()) eraser.window.hide()
	}

	private dropEraser(): void {
		const window = this.eraser?.window
		this.hideEraser()
		this.eraser = undefined
		// Not while the window is telling of the release that erased its drawing.
		if (window && !window.isDestroyed())
			setImmediate(() => {
				if (!window.isDestroyed()) window.destroy()
			})
	}

	/** The window of a close mark, its own size and above the windows over the panels. */
	private openButton(): BrowserWindow | undefined {
		let window: BrowserWindow
		try {
			window = new BrowserWindow({
				...WINDOW,
				width: CONTROL_SIZE,
				height: CONTROL_SIZE,
				// A mark on the corner of a panel at an edge of the screen lies partly off it.
				...(process.platform === 'darwin'
					? { type: 'panel' as const, roundedCorners: false, enableLargerThanScreen: true }
					: {}),
				acceptFirstMouse: true,
				webPreferences: { ...webPreferences(), javascript: false },
			})
		} catch {
			return
		}
		overlay(window, 2)
		window.setIgnoreMouseEvents(false)
		return window
	}

	private openEraser(): Eraser | undefined {
		const window = this.openButton()
		if (!window) return
		const eraser: Eraser = { window }
		this.eraser = eraser
		window.webContents.on('input-event', (_event, input) => {
			if (this.eraser !== eraser) return
			if (input.type === 'mouseDown') {
				if ((input as Electron.MouseInputEvent).button !== 'left' || !eraser.thing) return
				this.pressed?.(true)
				eraser.pressed = true
			} else if (input.type === 'mouseUp' && eraser.pressed) {
				eraser.pressed = undefined
				this.pressed?.(false)
				const { x, y } = input as Electron.MouseInputEvent
				// Let go off the button, nothing happens, as with any button.
				const thing = eraser.thing
				if (thing && eraser.at && this.there(thing) && inside({ x, y }, ON_BUTTON))
					this.changed?.({ kind: 'erased', keys: this.erase(thing) })
			}
		})
		void window.loadURL(page(ERASE_PAGE)).catch(() => {
			if (this.eraser === eraser) this.dropEraser()
		})
		return eraser
	}

	private openCloser(): Closer | undefined {
		const window = this.openButton()
		if (!window) return
		const closer: Closer = { window }
		this.closer = closer
		window.webContents.on('input-event', (_event, input) => {
			if (this.closer !== closer) return
			if (input.type === 'mouseDown') {
				if (!closer.at) return
				// A release that was never seen ends here.
				this.endDrag(false)
				this.pressed?.(true)
				const { button } = input as Electron.MouseInputEvent
				closer.pressed = button === 'left' && closer.drawn ? 'close' : 'other'
			} else if (input.type === 'mouseUp' && closer.pressed) {
				const pressed = closer.pressed
				closer.pressed = undefined
				this.pressed?.(false)
				const { x, y } = input as Electron.MouseInputEvent
				const key = this.hovered?.key
				// Let go off the button, nothing happens, as with any button.
				if (pressed === 'close' && key !== undefined && inside({ x, y }, ON_BUTTON))
					this.changed?.({ kind: 'closed', keys: this.close(key) })
			}
		})
		void window
			.loadURL(page(CLOSE_PAGE))
			.then(() => {
				closer.drawn = true
				// The pointer may already be on a panel.
				if (this.closer === closer) this.placeCloser()
			})
			.catch(() => {
				if (this.closer === closer) this.dropCloser()
			})
		return closer
	}

	/** Stands the close button on the corner of the panel the pointer is on, wherever that now is. */
	private placeCloser(): void {
		const board = this.board
		const key = this.hovered?.key
		const item = key === undefined ? undefined : board?.items.get(key)
		if (!board || item?.place.kind !== 'platter') {
			this.hideCloser()
			return
		}
		const closer = this.closer ?? this.openCloser()
		if (!closer || closer.window.isDestroyed()) return
		// Not a button until it is drawn: nothing that cannot be seen takes a press.
		if (!closer.drawn) return
		const at = panelMark(board.origin, board.usable, this.rect(item), item.place.radius)
		if (!closer.at || !sameRect(closer.at, at)) {
			closer.at = at
			closer.window.setBounds(at)
		}
		if (!closer.window.isVisible()) closer.window.showInactive()
	}

	private hideCloser(): void {
		const closer = this.closer
		if (!closer?.at) return
		closer.at = undefined
		if (closer.pressed) this.pressed?.(false)
		closer.pressed = undefined
		if (!closer.window.isDestroyed()) closer.window.hide()
	}

	private dropCloser(): void {
		const window = this.closer?.window
		this.hideCloser()
		this.closer = undefined
		// Not while the window is telling of the release that closed its panel.
		if (window && !window.isDestroyed())
			setImmediate(() => {
				if (!window.isDestroyed()) window.destroy()
			})
	}

	/** Puts a window over every panel there is, and reads the person's pointer while there is something
	 * to act on. `faded`: the panels that just went are still seen until it settles. */
	private watch(faded?: Promise<unknown>) {
		const board = this.board
		const panels = [...(board?.items ?? [])].filter(([, item]) => item.place.kind === 'platter')
		if (
			!board ||
			(!panels.length && !board.replaced.size && !board.things.size && !board.inkAreas.length)
		) {
			this.unwatch(faded)
			return
		}
		if (!panels.length) this.endDrag(false)
		// Loaded before the pointer comes, so that it is drawn when it is first stood on a panel.
		else if (!this.closer) this.openCloser()
		if (this.eraser?.thing && !this.there(this.eraser.thing)) this.hideEraser()
		// Where a panel still is while it moves has a window of its own.
		const left = [...board.replaced].filter(({ key, frame }) => {
			const item = board.items.get(key)
			return !(item?.place.kind === 'platter' && sameRect(this.rect(item), frame))
		})
		const wanted = new Set([...panels.map(([key]) => key), ...left.map(({ window }) => window)])
		for (const { window, key, frame } of left) this.placeControls(board, window, frame, key)
		for (const key of [...this.controls.keys()]) if (!wanted.has(key)) this.dropControls(key, faded)
		// In the order they are drawn in, so that the one on top also takes the press.
		for (const [key, item] of panels) this.placeControls(board, key, this.rect(item))
		if (this.hover) return
		this.hover = setInterval(() => this.follow(), HOVER_MS)
		this.hover.unref?.()
	}

	private unwatch(faded?: Promise<unknown>) {
		clearInterval(this.hover)
		this.hover = undefined
		this.endDrag(false)
		for (const key of [...this.controls.keys()]) this.dropControls(key, faded)
		this.dropEraser()
		this.dropCloser()
		this.used = undefined
	}

	private cursor(): Point | undefined {
		try {
			return screen.getCursorScreenPoint()
		} catch {
			return
		}
	}

	private follow() {
		const board = this.board
		if (!board || this.drag) return
		const cursor = this.cursor()
		if (!cursor) return
		const eraser = this.eraser
		if (eraser?.pressed) {
			if (eraser.at && !inside(cursor, eraser.at)) this.pressed?.(false)
			return
		}
		const pressed = [...this.controls.values()].find((controls) => controls.pressed)
		if (pressed) {
			// Held off the panel, as after a press on its close button: what they scroll there is theirs.
			if (pressed.at && !inside(cursor, pressed.at)) this.pressed?.(false)
			return
		}
		const closer = this.closer
		if (closer?.pressed) {
			if (closer.at && !inside(cursor, closer.at)) this.pressed?.(false)
			return
		}
		const local = { x: cursor.x - board.origin.x, y: cursor.y - board.origin.y }
		// By the close button that is up it stays, also beyond its panel, where a part of it stands.
		const kept = !!closer?.at && inside(cursor, grown(closer.at, MARK_REACH))
		if (!kept) {
			// The panel drawn last lies on top.
			const over = [...board.items]
				.reverse()
				.find(([, item]) => item.place.kind === 'platter' && inside(local, this.rect(item)))
			this.showClose(over && this.controls.get(over[0]))
		}
		// On the close button no other button comes to lie over it.
		if (closer?.at && inside(cursor, closer.at) && !(eraser?.at && inside(cursor, eraser.at)))
			return this.hideEraser()
		this.followDrawings(board, cursor)
	}

	/** Shows the close button of one panel and no other. */
	private showClose(next?: Controls) {
		if (this.hovered === next) return
		this.hovered = next
		this.placeCloser()
	}

	/** False where the panel is on the screen and no window can take its presses. */
	private placeControls(board: Board, key: string, frame: Rect, panel = key): boolean {
		// Over the part of the panel that is on the screen and nothing beside it: a press next to what is
		// seen is the app's.
		const across = (from: number, size: number, limit: number) => {
			const start = Math.max(Math.round(from), 0)
			const end = Math.min(Math.round(from + size), limit)
			return [start, end - start] as const
		}
		const [left, width] = across(frame.x, frame.width, board.size.width)
		const [top, height] = across(frame.y, frame.height, board.size.height)
		if (width <= 0 || height <= 0) {
			// The window a panel is dragged by gets the release too, wherever it is made: it stays until then.
			if (this.drag?.key !== key) this.dropControls(key)
			else if (this.hovered?.key === key) this.placeCloser()
			return true
		}
		const controls = this.controls.get(key) ?? this.openControls(key, panel)
		if (!controls || controls.window.isDestroyed()) return false
		const bounds = { x: board.origin.x + left, y: board.origin.y + top, width, height }
		if (!controls.at || !sameRect(controls.at, bounds)) {
			controls.at = bounds
			controls.window.setBounds(bounds)
			if (!controls.window.isVisible()) controls.window.showInactive()
		}
		if (this.hovered === controls) this.placeCloser()
		return true
	}

	/** `faded`: its panel is still seen until this settles, and the window goes on taking the press. */
	private dropControls(key: string, faded?: Promise<unknown>) {
		const controls = this.controls.get(key)
		if (!controls) return
		this.controls.delete(key)
		if (this.hovered === controls) {
			this.hovered = undefined
			this.hideCloser()
		}
		if (controls.pressed) this.pressed?.(false)
		controls.pressed = undefined
		const { window } = controls
		if (window.isDestroyed()) return
		const gone = () => {
			this.leaving.delete(window)
			if (!window.isDestroyed()) window.destroy()
		}
		if (faded) {
			// Also gone when the drawings are all taken away at once.
			this.leaving.add(window)
			void faded.then(gone, gone)
			return
		}
		window.hide()
		// Not while the window is telling of the release that closed its panel.
		setImmediate(gone)
	}

	private openControls(key: string, panel: string): Controls | undefined {
		let window: BrowserWindow
		try {
			window = new BrowserWindow({
				...WINDOW,
				width: CONTROL_SIZE,
				height: CONTROL_SIZE,
				// A panel of its own takes a click without bringing this app forward.
				...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
				acceptFirstMouse: true,
				webPreferences: { ...webPreferences(), javascript: false },
			})
		} catch {
			return
		}
		const controls: Controls = { window, key }
		this.controls.set(key, controls)
		overlay(window, 1)
		// Said outright, so that a press on a clear part of the panel does not pass through to what is
		// beneath.
		window.setIgnoreMouseEvents(false)
		window.webContents.on('input-event', (_event, input) => {
			if (this.controls.get(key) !== controls) return
			if (input.type === 'mouseDown') {
				const { button } = input as Electron.MouseInputEvent
				// A release that was never seen ends here.
				this.endDrag(false)
				this.pressed?.(true)
				// Also one that does nothing here is told as over, should this window go meanwhile.
				controls.pressed = 'other'
				if (button !== 'left' || !controls.at) return
				// Where a panel only still is, the press is taken and does nothing.
				if (panel !== key) return
				controls.pressed = 'handle'
				this.startDrag(key)
			} else if (input.type === 'mouseUp') {
				this.pressed?.(false)
				const pressed = controls.pressed
				controls.pressed = undefined
				if (pressed === 'handle') this.endDrag(true)
			}
		})
		void window.loadURL(page(CONTROLS_PAGE)).catch(() => {
			// A panel that cannot take its presses is taken away, not left for them to pass through.
			if (this.controls.get(key) === controls) this.close(key)
		})
		return controls
	}

	private startDrag(key: string) {
		const board = this.board
		const from = this.cursor()
		if (!board || !from) return
		this.endDrag(false)
		this.hideEraser()
		const timer = setInterval(() => this.dragStep(), DRAG_MS)
		timer.unref?.()
		this.drag = {
			key,
			from,
			moving: new Map(this.group(board, key).map(([other, item]) => [other, { ...item.offset }])),
			timer,
			until: Date.now() + MAX_DRAG_MS,
			moved: false,
		}
	}

	private dragStep() {
		const board = this.board
		const drag = this.drag
		if (!board || !drag) return
		if (Date.now() > drag.until) return this.endDrag(true)
		const cursor = this.cursor()
		if (!cursor) return
		const dx = Math.round(cursor.x - drag.from.x)
		const dy = Math.round(cursor.y - drag.from.y)
		if (!drag.moved && Math.hypot(dx, dy) < DRAG_FROM) return
		drag.moved = true
		const moved: [string, string][] = []
		for (const [key, before] of drag.moving) {
			const item = board.items.get(key)
			if (!item) continue
			const offset = { x: before.x + dx, y: before.y + dy }
			if (offset.x === item.offset.x && offset.y === item.offset.y) continue
			item.offset = offset
			item.revision = ++this.revision
			moved.push([item.name, offsetStyle(offset)])
		}
		if (!moved.length || board.window.isDestroyed()) return
		const panel = board.items.get(drag.key)
		if (panel) this.placeControls(board, drag.key, this.rect(panel))
		void board.window.webContents
			.executeJavaScript(
				`for(const [n,t] of ${JSON.stringify(moved)}){const e=document.getElementById(n);if(e)e.style.translate=t}`,
			)
			.catch(() => {})
	}

	private endDrag(tell: boolean) {
		const drag = this.drag
		if (!drag) return
		// The pointer may have gone on since it was last read. A drag past its time is not read again: that
		// reading is what ends it.
		if (tell && Date.now() <= drag.until) this.dragStep()
		if (this.drag !== drag) return
		this.drag = undefined
		clearInterval(drag.timer)
		// However the drag ends, the press that began it is no longer excused.
		const controls = this.controls.get(drag.key)
		if (controls?.pressed) this.pressed?.(false)
		if (controls) controls.pressed = undefined
		const item = this.board?.items.get(drag.key)
		// Let go off the screen, the panel has no part left to take a press with.
		if (tell && this.board && item) this.placeControls(this.board, drag.key, this.rect(item))
		if (!tell || !drag.moved || !item) return
		const frame = this.rect(item)
		const at = (x: number, y: number): [number, number] => [
			Math.round(x * item.scale.x),
			Math.round(y * item.scale.y),
		]
		this.changed?.({
			kind: 'moved',
			from: at(frame.x, frame.y),
			to: at(frame.x + frame.width, frame.y + frame.height),
		})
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
				...WINDOW,
				x,
				y,
				width,
				height,
				...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
				webPreferences: webPreferences(),
			})
		} catch {
			return
		}
		overlay(window, 0)
		window.setIgnoreMouseEvents(true)
		let settle!: (ready: boolean) => void
		const ready = new Promise<boolean>((resolve) => {
			settle = resolve
		})
		const closing = new Set<() => void>()
		const timer = setTimeout(() => dismiss(), LOAD_TIMEOUT_MS)
		timer.unref?.()
		const board: Board = {
			window,
			display: display.id,
			origin: { x, y },
			size: { width, height },
			usable: display.workArea ?? display.bounds,
			ready,
			closing,
			drawings: new Map(),
			asked: new Map(),
			items: new Map(),
			things: new Map(),
			inkAreas: [],
			replaced: new Set(),
			next: 1,
			stop: () => {
				clearTimeout(timer)
				settle(false)
				for (const end of closing) end()
				closing.clear()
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
			.loadURL(page(boardPage(accent())))
			.then(() => {
				clearTimeout(timer)
				settle(true)
			})
			.catch(dismiss)
		return board
	}
}

/** A rectangle the page answered with, when it is one with something in it. */
function rectOf(value: unknown): Rect | undefined {
	if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) return
	const [x, y, width, height] = value as [number, number, number, number]
	return width > 0 || height > 0 ? { x, y, width, height } : undefined
}

/**
 * One board for each display, so that drawing on one leaves what is on the others. A drawing with the
 * name of one on another display takes its place, once it is shown: until then, and where it cannot
 * be, the one there stays. What names no display is done on every board.
 */
export class LiveBoards {
	private readonly boards = new Map<number, LiveBoard>()

	constructor(private readonly events: ConstructorParameters<typeof LiveBoard> = []) {}

	get drawn(): boolean {
		return [...this.boards.values()].some((board) => board.drawn)
	}

	private on(display: Display): LiveBoard {
		let board = this.boards.get(display.id)
		if (!board) {
			board = new LiveBoard(...this.events)
			this.boards.set(display.id, board)
		}
		return board
	}

	async draw(...args: Parameters<LiveBoard['draw']>): Promise<boolean> {
		const [display, drawing, , current, takes] = args
		if (current?.() === false) return false
		const board = this.on(display)
		const names = [drawing.id, takes].filter((name) => name !== undefined)
		const replaced = [...this.boards.values()]
			.filter((other) => other !== board)
			.flatMap((other) => names.flatMap((name) => other.standing(name) ?? []))
		const shown = await board.draw(...args)
		if (shown) for (const remove of replaced) remove()
		return shown
	}

	async ink(...args: Parameters<LiveBoard['ink']>): Promise<boolean> {
		const [display, ops, current] = args
		// What is taken back is taken from where it is, whichever display is shown now.
		if (!ops.length || !ops.every((op) => op.kind === 'drop')) return this.on(display).ink(...args)
		const done = await Promise.all(
			[...this.boards.values()].map((board) => board.ink(display, ops, current)),
		)
		return done.every(Boolean)
	}

	/** A click of the model's on the display it looks at. */
	press(display: number | undefined, ...args: Parameters<LiveBoard['press']>) {
		return display === undefined ? undefined : this.boards.get(display)?.press(...args)
	}

	remove(key: string): void {
		for (const board of this.boards.values()) board.remove(key)
	}

	stopInk(): void {
		for (const board of this.boards.values()) board.stopInk()
	}

	clear(...args: Parameters<LiveBoard['clear']>): void {
		for (const board of this.boards.values()) board.clear(...args)
	}

	point(): void {
		for (const board of this.boards.values()) board.point()
	}
}
