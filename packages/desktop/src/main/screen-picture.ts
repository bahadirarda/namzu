/**
 * A picture of another program's window, of an area or of a whole screen, for Quick Entry.
 *
 * Namzu's own windows are out of sight while the screen is read, and the windows of an application
 * on the Denied apps list are never offered and are painted over in whatever is taken.
 */

import { type ScreenArea, deniedScreenAreas } from '@namzu/sdk'
import { MAX_FILE_BYTES } from '../shared/attachment-limits.js'

export interface Rect {
	x: number
	y: number
	width: number
	height: number
}

export interface ScreenDisplay {
	id: number
	/** In the units Electron places windows in. */
	bounds: Rect
}

export interface PictureWindow {
	/** The application's name, as it is told to a person. */
	app: string
	bounds: Rect
	denied: boolean
}

export interface Selection {
	displayId: number
	rect: Rect
	/** The application whose window was clicked. */
	app?: string
	/** Where that window was. */
	window?: Rect
}

/** The part of a picture this module uses; Electron's `NativeImage` has it. */
export interface Picture {
	isEmpty(): boolean
	getSize(): { width: number; height: number }
	crop(rect: Rect): Picture
	toBitmap(): Buffer
	toPNG(): Buffer
	toJPEG(quality: number): Buffer
}

export interface Concealment {
	/** Whether no other window of this app has come into sight since. */
	intact(): boolean
	restore(): void
}

export type CaptureKind = 'window' | 'area'

export type CaptureAnswer =
	| { name: string; bytes: Uint8Array }
	| { problem: string }
	/** The system has not let Namzu see the screen yet. */
	| { permission: true }
	/** The person went to something else: the box is not brought back over it. */
	| { left: true }
	/** The person let go of it. */
	| Record<string, never>

export interface ScreenAreaReader {
	read(signal?: AbortSignal): Promise<readonly ScreenArea[]>
	close(): Promise<void>
}

export interface ScreenPictureDeps {
	/** Where the windows are read from; `builtOnly` asks for one that costs nothing to start. */
	reader(builtOnly: boolean): ScreenAreaReader | undefined
	/** The Denied apps list. Rejects where it cannot be read. */
	denied(): Promise<readonly string[]>
	own(): readonly string[]
	displays(): ScreenDisplay[]
	/** A rectangle in the reader's units as the parts of it that windows are placed in. */
	toDip(bounds: Rect): Rect[]
	/** Whether the system lets this app read the screen. */
	permitted(): boolean
	/** A picture of a whole display. */
	grab(display: ScreenDisplay): Promise<Picture | undefined>
	/** Puts Namzu's windows out of sight. */
	conceal(): Concealment
	/** Waits for the screen to be drawn without what was just put away. */
	settle(): Promise<void>
	/**
	 * What the person points at; `left` when they went elsewhere instead. `known` is false where
	 * the windows could not be read, so a click can only mean the whole screen.
	 */
	select(
		displays: ScreenDisplay[],
		windows: PictureWindow[],
		known: boolean,
	): Promise<Selection | 'left' | undefined>
	fromBitmap(bitmap: Buffer, size: { width: number; height: number }): Picture
	now(): Date
}

export const PICTURE_PROBLEMS = {
	denied: 'The Denied apps list couldn’t be read, so no screenshot was taken.',
	windows: 'Namzu couldn’t find the open windows, so no screenshot was taken.',
	noWindow: 'There is no other window to take a screenshot of.',
	listed: 'That is an app on the Denied apps list, so no screenshot was taken.',
	moving: 'A window of an app on the Denied apps list kept moving, so no screenshot was taken.',
	failed: 'The screenshot couldn’t be taken.',
	gone: 'That window moved or closed, so no screenshot was taken.',
} as const

/** The system's own bars and overlays: not windows a person means. */
const SHELL_PARTS = new Set(
	[
		'Dock',
		'Window Server',
		'WindowManager',
		'Control Center',
		'Notification Center',
		'SystemUIServer',
		'Spotlight',
		'Namzu Computer Use',
		'ShellExperienceHost',
		'SearchHost',
		'StartMenuExperienceHost',
		'TextInputHost',
	].map((name) => name.toLowerCase()),
)
/** How often a picture is taken again while a listed window moves. */
const TRIES = 3
/** Painted beyond a listed window's edge, so that rounding leaves no line of it. */
const MARGIN = 2
/** A window smaller than this is a bar, a badge or a tooltip. */
const SMALLEST = { width: 120, height: 80 }

const plainName = (app: string): string => app.replace(/\.exe$/i, '')

export function intersection(one: Rect, two: Rect): Rect | undefined {
	const x = Math.max(one.x, two.x)
	const y = Math.max(one.y, two.y)
	const width = Math.min(one.x + one.width, two.x + two.width) - x
	const height = Math.min(one.y + one.height, two.y + two.height) - y
	return width > 0 && height > 0 ? { x, y, width, height } : undefined
}

const covers = (outer: Rect, inner: Rect): boolean =>
	outer.x <= inner.x &&
	outer.y <= inner.y &&
	outer.x + outer.width >= inner.x + inner.width &&
	outer.y + outer.height >= inner.y + inner.height

/** The display that shows most of a rectangle. */
export function displayOf(rect: Rect, displays: ScreenDisplay[]): ScreenDisplay | undefined {
	let best: ScreenDisplay | undefined
	let most = 0
	for (const display of displays) {
		const shared = intersection(rect, display.bounds)
		const size = shared ? shared.width * shared.height : 0
		if (size > most) {
			best = display
			most = size
		}
	}
	return best
}

/**
 * The windows a person can mean, front first. Namzu's own and the system's parts are left out; an
 * application on the Denied apps list stays, marked, so that it can be painted over.
 */
export function pictureWindows(
	areas: readonly ScreenArea[],
	options: {
		own: readonly string[]
		denied: readonly string[]
		toDip(bounds: Rect): Rect[]
	},
): PictureWindow[] {
	const own = new Set(options.own.map((name) => plainName(name).toLowerCase()))
	const listed = new Set(deniedScreenAreas(areas, options.denied))
	const windows: PictureWindow[] = []
	for (const area of areas) {
		const app = plainName(area.app)
		// One whose application could not be read may be on the list.
		const denied = listed.has(area) || (app === '' && options.denied.length > 0)
		const key = app.toLowerCase()
		if (!denied && (own.has(key) || SHELL_PARTS.has(key))) continue
		const parts = options.toDip(area.bounds)
		if (denied) {
			for (const bounds of parts) windows.push({ app, bounds, denied })
			continue
		}
		// Largest first: that is the part a screenshot of the window in front takes.
		parts.sort((a, b) => b.width * b.height - a.width * a.height)
		const [largest] = parts
		if (!largest || largest.width < SMALLEST.width || largest.height < SMALLEST.height) continue
		for (const bounds of parts) windows.push({ app, bounds, denied })
	}
	return windows
}

export function frontWindow(
	windows: readonly PictureWindow[],
	displays: ScreenDisplay[],
): PictureWindow | undefined {
	return windows.find((window) => !window.denied && displayOf(window.bounds, displays))
}

/** A rectangle of the screen as pixels of a picture of the display it is on. */
export function pixelRect(
	rect: Rect,
	display: ScreenDisplay,
	picture: { width: number; height: number },
): Rect {
	const across = picture.width / display.bounds.width
	const down = picture.height / display.bounds.height
	const left = Math.round((rect.x - display.bounds.x) * across)
	const top = Math.round((rect.y - display.bounds.y) * down)
	const x = Math.max(0, left)
	const y = Math.max(0, top)
	const right = Math.min(
		picture.width,
		Math.round((rect.x + rect.width - display.bounds.x) * across),
	)
	const bottom = Math.min(
		picture.height,
		Math.round((rect.y + rect.height - display.bounds.y) * down),
	)
	return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) }
}

/** Paints rectangles of a BGRA bitmap black. */
export function paintOver(bitmap: Buffer, width: number, rects: readonly Rect[]): void {
	for (const rect of rects) {
		for (let row = rect.y; row < rect.y + rect.height; row += 1) {
			const start = (row * width + rect.x) * 4
			bitmap.fill(0, start, start + rect.width * 4)
			for (let alpha = start + 3; alpha < start + rect.width * 4; alpha += 4) bitmap[alpha] = 255
		}
	}
}

export function pictureName(app: string | undefined, at: Date): string {
	const two = (value: number) => String(value).padStart(2, '0')
	const time = `${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`
	const of = app?.replace(/[\\/:]+/g, ' ').trim()
	return of ? `Screenshot of ${of} ${time}.png` : `Screenshot ${time}.png`
}

export class ScreenPicture {
	private areas: ScreenAreaReader | undefined

	constructor(private readonly deps: ScreenPictureDeps) {}

	/** The application of the window in front, where it can be told without starting anything big. */
	async front(): Promise<string | undefined> {
		// Which windows there are needs no access to the screen; a listed application is never named.
		try {
			const windows = await this.windows(await this.deps.denied(), true)
			return windows && frontWindow(windows, this.deps.displays())?.app
		} catch {
			return undefined
		}
	}

	/** `app`: for a window, the application the person was offered. */
	async take(kind: CaptureKind, app?: string): Promise<CaptureAnswer> {
		if (!this.deps.permitted()) return { permission: true }
		let denied: readonly string[]
		try {
			denied = await this.deps.denied()
		} catch {
			return { problem: PICTURE_PROBLEMS.denied }
		}
		const before = await this.windows(denied, false)
		// Without the windows, nothing says where a listed application is.
		if (!before && (denied.length > 0 || kind === 'window'))
			return { problem: PICTURE_PROBLEMS.windows }
		const displays = this.deps.displays()
		if (kind === 'window') {
			const front = frontWindow(
				(before ?? []).filter((window) => app === undefined || window.app === app),
				displays,
			)
			const display = front && displayOf(front.bounds, displays)
			const rect = front && display && intersection(front.bounds, display.bounds)
			if (!front || !display || !rect) return { problem: PICTURE_PROBLEMS.noWindow }
			return this.concealed(
				this.shoot(
					display,
					{ displayId: display.id, rect, app: front.app, window: front.bounds },
					denied,
				),
			)
		}
		// Out of sight while the person points, so what they see is what will be taken.
		return this.concealed(async (concealment) => {
			const picked = await this.deps.select(displays, before ?? [], before !== undefined)
			if (picked === 'left') return { left: true }
			if (!picked) return {}
			const display = displays.find((one) => one.id === picked.displayId)
			if (!display) return { problem: PICTURE_PROBLEMS.failed }
			return this.shoot(display, picked, denied)(concealment)
		})
	}

	close(): void {
		const reader = this.areas
		this.areas = undefined
		void reader?.close().catch(() => undefined)
	}

	private async windows(
		denied: readonly string[],
		builtOnly: boolean,
	): Promise<PictureWindow[] | undefined> {
		try {
			this.areas ??= this.deps.reader(builtOnly)
			if (!this.areas) return undefined
			return pictureWindows(await this.areas.read(), {
				own: this.deps.own(),
				denied,
				toDip: (bounds) => this.deps.toDip(bounds),
			})
		} catch {
			// A reader that failed is made anew the next time.
			this.close()
			return undefined
		}
	}

	private async concealed(
		act: (concealment: Concealment) => Promise<CaptureAnswer>,
	): Promise<CaptureAnswer> {
		const concealment = this.deps.conceal()
		try {
			return await act(concealment)
		} catch {
			return { problem: PICTURE_PROBLEMS.failed }
		} finally {
			concealment.restore()
		}
	}

	private shoot(
		display: ScreenDisplay,
		selection: Selection,
		/** The list as it was when the screenshot was asked for. */
		first: readonly string[],
	): (concealment: Concealment) => Promise<CaptureAnswer> {
		return async (concealment) => {
			// Read again: the list may have changed while the person was pointing.
			let denied: readonly string[]
			try {
				denied = [...new Set([...first, ...(await this.deps.denied())])]
			} catch {
				return { problem: PICTURE_PROBLEMS.denied }
			}
			const listedNow = async (): Promise<PictureWindow[] | undefined> =>
				denied.length === 0
					? []
					: (await this.windows(denied, false))?.filter((window) => window.denied)
			await this.deps.settle()
			for (let attempt = 0; attempt < TRIES; attempt += 1) {
				const before = await listedNow()
				const full = before && (await this.deps.grab(display))
				const after = before && (await listedNow())
				if (!before || !after) return { problem: PICTURE_PROBLEMS.windows }
				if (!full || full.isEmpty() || !concealment.intact())
					return { problem: PICTURE_PROBLEMS.failed }
				if (selection.window) {
					const still = (await this.windows(denied, false))?.some(
						(window) =>
							window.app === selection.app &&
							JSON.stringify(window.bounds) === JSON.stringify(selection.window),
					)
					if (!still) return { problem: PICTURE_PROBLEMS.gone }
				}
				// A listed window that moved while the picture was taken may be anywhere between.
				if (JSON.stringify(before) === JSON.stringify(after))
					return this.cut(full, display, selection, after)
			}
			return { problem: PICTURE_PROBLEMS.moving }
		}
	}

	private cut(
		full: Picture,
		display: ScreenDisplay,
		selection: Selection,
		listed: readonly PictureWindow[],
	): CaptureAnswer {
		if (listed.some((window) => covers(window.bounds, selection.rect)))
			return { problem: PICTURE_PROBLEMS.listed }
		const size = full.getSize()
		const area = pixelRect(selection.rect, display, size)
		let picture = full.crop(area)
		const cropped = { x: 0, y: 0, ...picture.getSize() }
		const hidden = listed.flatMap((window) => {
			if (!intersection(window.bounds, display.bounds)) return []
			const at = pixelRect(window.bounds, display, size)
			const painted = intersection(
				{
					x: at.x - area.x - MARGIN,
					y: at.y - area.y - MARGIN,
					width: at.width + 2 * MARGIN,
					height: at.height + 2 * MARGIN,
				},
				cropped,
			)
			return painted ? [painted] : []
		})
		if (hidden.length > 0) {
			const bitmap = picture.toBitmap()
			paintOver(bitmap, cropped.width, hidden)
			picture = this.deps.fromBitmap(bitmap, picture.getSize())
		}
		const name = pictureName(selection.app, this.deps.now())
		const png = picture.toPNG()
		if (png.byteLength <= MAX_FILE_BYTES) return { name, bytes: new Uint8Array(png) }
		return { name: name.replace(/\.png$/, '.jpg'), bytes: new Uint8Array(picture.toJPEG(90)) }
	}
}
