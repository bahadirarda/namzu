import { EventEmitter } from 'node:events'
import type { Display } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ windows: [] as TestWindow[], load: vi.fn(), run: vi.fn() }))

class TestWindow extends EventEmitter {
	webContents = Object.assign(new EventEmitter(), {
		setWindowOpenHandler: vi.fn(),
		executeJavaScript: (script: string) => fake.run(script),
	})
	setAlwaysOnTop = vi.fn()
	setVisibleOnAllWorkspaces = vi.fn()
	setIgnoreMouseEvents = vi.fn()
	setContentProtection = vi.fn()
	showInactive = vi.fn(() => {
		this.visible = true
	})
	private visible = false
	private destroyed = false
	url = ''
	bounds = { x: 0, y: 0, width: 0, height: 0 }
	setBounds = vi.fn((bounds: TestWindow['bounds']) => {
		this.bounds = bounds
	})
	hide = vi.fn(() => {
		this.visible = false
	})
	destroy = vi.fn(() => {
		this.destroyed = true
		this.emit('closed')
	})
	constructor(readonly options: { focusable?: boolean }) {
		super()
		fake.windows.push(this)
	}
	isDestroyed() {
		return this.destroyed
	}
	isVisible() {
		return this.visible && !this.destroyed
	}
	loadURL(url: string): Promise<void> {
		this.url = decodeURIComponent(url)
		return fake.load(url)
	}
}
const pointer = { x: -999, y: -999 }
const screen = Object.assign(new EventEmitter(), { getCursorScreenPoint: () => ({ ...pointer }) })
vi.doMock('electron', () => ({ BrowserWindow: TestWindow, screen }))
const { LiveBoard } = await import('./live-board.js')

const display = { id: 4, bounds: { x: 0, y: 0, width: 800, height: 450 } } as Display
const picture = { width: 1600, height: 900 }
const label = (text: string, id?: string) =>
	({ kind: 'label', at: [10, 10], text, style: {}, ...(id ? { id } : {}) }) as const

beforeEach(() => {
	Object.assign(pointer, { x: -999, y: -999 })
	fake.windows.length = 0
	fake.load.mockReset().mockResolvedValue(undefined)
	fake.run.mockReset().mockResolvedValue(true)
	vi.useFakeTimers()
})
afterEach(() => {
	screen.removeAllListeners()
	vi.useRealTimers()
})

describe('the live board', () => {
	it('adds each drawing to one window that takes no input and stays', async () => {
		const board = new LiveBoard()
		expect(await board.draw(display, label('One'), picture)).toBe(true)
		expect(await board.draw(display, label('Two'), picture)).toBe(true)
		vi.advanceTimersByTime(600_000)
		expect(fake.windows).toHaveLength(1)
		const window = fake.windows[0] as TestWindow
		expect(window.isVisible()).toBe(true)
		expect(window.options.focusable).toBe(false)
		expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
		expect(window.setContentProtection).toHaveBeenCalledWith(true)
		expect(fake.run.mock.calls[0]?.[0]).toContain('id=\\"d1\\"')
		expect(fake.run.mock.calls[1]?.[0]).toContain('id=\\"d2\\"')
		board.clear()
		expect(window.isDestroyed()).toBe(true)
		expect(screen.listenerCount('display-removed')).toBe(0)
	})

	it('puts a drawing with a known name in the place of the earlier one', async () => {
		const board = new LiveBoard()
		await board.draw(display, label('One', 'title'), picture)
		await board.draw(display, label('Two', 'title'), picture)
		expect(fake.run.mock.calls[1]?.[0]).toContain('id=\\"d1\\"')
		expect(fake.run.mock.calls[1]?.[0]).toContain('Two')
	})

	it('drops the oldest drawing once there are too many', async () => {
		const board = new LiveBoard()
		for (let i = 0; i < 65; i++) await board.draw(display, label(`${i}`), picture)
		expect(fake.run.mock.calls[63]?.[0]).toContain('for(const d of [])')
		expect(fake.run.mock.calls[64]?.[0]).toContain('for(const d of ["d1"])')
	})

	it.each(['not current', 'outside', 'load failed', 'crashed', 'page failed', 'cleared meanwhile'])(
		'shows nothing and says so when it is %s',
		async (reason) => {
			const board = new LiveBoard()
			if (reason === 'load failed') fake.load.mockRejectedValue(new Error('no'))
			if (reason === 'crashed') fake.load.mockReturnValue(new Promise(() => {}))
			if (reason === 'page failed') fake.run.mockRejectedValue(new Error('no'))
			const place = reason === 'outside' ? { width: 5, height: 5 } : picture
			const shown = board.draw(display, label('One'), place, () => reason !== 'not current')
			if (reason === 'crashed') fake.windows[0]?.webContents.emit('render-process-gone')
			if (reason === 'cleared meanwhile') board.clear()
			expect(await shown).toBe(false)
			expect(fake.windows.every((w) => w.isDestroyed())).toBe(true)
			expect(screen.listenerCount('display-removed')).toBe(0)
		},
	)

	it('goes away with its display', async () => {
		const board = new LiveBoard()
		await board.draw(display, label('One'), picture)
		screen.emit('display-metrics-changed', {}, { id: 9 })
		expect(fake.windows[0]?.isDestroyed()).toBe(false)
		screen.emit('display-metrics-changed', {}, display)
		expect(fake.windows[0]?.isDestroyed()).toBe(true)
	})
})

/** The window of the close button of panels, or of the button that erases a drawing. */
const button = (title: 'Close panel' | 'Erase this drawing') =>
	fake.windows.find((window) => window.url.includes(`title="${title}"`)) as TestWindow

/** The person's pointer goes here, and the board reads it. */
async function hover(x: number, y: number) {
	Object.assign(pointer, { x, y })
	await vi.advanceTimersByTimeAsync(80)
}

const click = (window: TestWindow, x = 10, y = 10) => {
	for (const type of ['mouseDown', 'mouseUp'])
		window.webContents.emit('input-event', {}, { type, x, y, button: 'left' })
}

describe('the close button of a panel', () => {
	const screenSized = { width: 800, height: 450 }
	const panel = (from: [number, number], to: [number, number], radius?: number) =>
		({
			kind: 'platter',
			from,
			to,
			style: {},
			id: 'p',
			...(radius === undefined ? {} : { radius }),
		}) as const

	// Each button is centred r * (1 - cos 45) in from the panel's corner on both sides, r being the
	// panel's corner radius in points: 5.9 for the 20 that a platter has by itself.
	it.each([
		['short text', screenSized, [300, 200], [460, 244], undefined, [296, 196]],
		['long text', screenSized, [50, 200], [750, 260], undefined, [46, 196]],
		['many lines', screenSized, [300, 100], [630, 320], undefined, [296, 96]],
		['the top left corner', screenSized, [0, 0], [220, 60], undefined, [0, 0]],
		['the top edge', screenSized, [300, 0], [520, 60], undefined, [296, 0]],
		['the left edge', screenSized, [0, 200], [220, 260], undefined, [0, 196]],
		['the right edge', screenSized, [580, 200], [800, 260], undefined, [576, 196]],
		['the bottom edge', screenSized, [300, 390], [520, 450], undefined, [296, 386]],
		['a picture of twice the pixels', picture, [200, 200], [640, 280], undefined, [93, 93]],
		[
			'a picture of half the pixels',
			{ width: 400, height: 225 },
			[0, 0],
			[100, 40],
			undefined,
			[2, 2],
		],
		['a panel smaller than the button', screenSized, [350, 200], [380, 224], undefined, [344, 194]],
		['a radius of its own', screenSized, [300, 200], [500, 300], 40, [302, 202]],
		['square corners', screenSized, [300, 200], [500, 300], 0, [290, 190]],
	] as const)('stands on the corner: %s', async (_name, size, from, to, radius, [x, y]) => {
		const board = new LiveBoard()
		expect(await board.draw(display, panel([...from], [...to], radius), size)).toBe(true)
		const scale = display.bounds.width / size.width
		await hover(((from[0] + to[0]) / 2) * scale, ((from[1] + to[1]) / 2) * scale)
		expect(button('Close panel').isVisible()).toBe(true)
		expect(button('Close panel').bounds).toEqual({ x, y, width: 20, height: 20 })
		board.clear()
	})

	it('stands on the corner on a display that is not at the origin', async () => {
		const board = new LiveBoard()
		const beside = { id: 5, bounds: { x: -800, y: 100, width: 800, height: 450 } } as Display
		await board.draw(beside, panel([0, 0], [220, 60]), screenSized)
		await hover(-700, 130)
		// Its corner is the display's, so the whole button stands inside the display.
		expect(button('Close panel').bounds).toEqual({ x: -800, y: 100, width: 20, height: 20 })
		board.clear()
	})

	it('takes a press on its own square and nowhere else', async () => {
		const board = new LiveBoard()
		await board.draw(display, panel([300, 200], [460, 244]), screenSized)
		board.point()
		// Not shown, so it is no button yet.
		expect(board.press({ x: 306, y: 206 }, true)).toBeUndefined()
		await hover(380, 222)
		board.point()
		expect(board.press({ x: 295, y: 206 }, true)).toBeUndefined()
		expect(board.press({ x: 316, y: 206 }, true)).toBeUndefined()
		expect(board.press({ x: 306, y: 216 }, true)).toBeUndefined()
		expect(board.press({ x: 296, y: 196 }, false)).toBe('refused')
		expect(board.press({ x: 296, y: 196 }, true)).toBe('closed')
		expect(button('Close panel').isVisible()).toBe(false)
		board.clear()
	})

	it('sends no click where a button came or went since the model looked', async () => {
		const board = new LiveBoard()
		await board.draw(display, panel([300, 200], [460, 244]), screenSized)
		board.point()
		await hover(380, 222)
		// It came up after the look: the click was meant for what lies there.
		expect(board.press({ x: 298, y: 198 }, true)).toBe('changed')
		board.point()
		await hover(600, 400)
		// It went after the look: the click was meant for the button.
		expect(board.press({ x: 298, y: 198 }, true)).toBe('changed')
		// Away from where it was, nothing changed for the click.
		expect(board.press({ x: 500, y: 300 }, true)).toBeUndefined()
		board.clear()
	})

	it('is no button until it is drawn', async () => {
		let load: () => void = () => {}
		const page = new Promise<void>((resolve) => {
			load = resolve
		})
		fake.load.mockImplementation((url: string) =>
			decodeURIComponent(url).includes('title="Close panel"') ? page : Promise.resolve(),
		)
		const board = new LiveBoard()
		await board.draw(display, panel([300, 200], [460, 244]), screenSized)
		await hover(380, 222)
		board.point()
		expect(button('Close panel').isVisible()).toBe(false)
		expect(board.press({ x: 298, y: 198 }, true)).toBeUndefined()
		load()
		await vi.advanceTimersByTimeAsync(0)
		expect(button('Close panel').isVisible()).toBe(true)
		board.point()
		expect(board.press({ x: 298, y: 198 }, true)).toBe('closed')
		board.clear()
	})

	it('stays on the screen while its panel is dragged off it', async () => {
		const board = new LiveBoard()
		await board.draw(display, panel([300, 200], [460, 244]), screenSized)
		const controls = fake.windows.find((w) => w.url.includes('cursor:grab')) as TestWindow
		await hover(380, 222)
		controls.webContents.emit(
			'input-event',
			{},
			{ type: 'mouseDown', x: 80, y: 22, button: 'left' },
		)
		await hover(20, 222)
		expect(button('Close panel').bounds).toMatchObject({ x: 0, y: 196 })
		board.clear()
	})

	it('closes the panel on the person, and keeps its own window from dragging it', async () => {
		const changed = vi.fn()
		const board = new LiveBoard(changed)
		await board.draw(display, panel([300, 200], [460, 244]), screenSized)
		const controls = fake.windows.find((w) => w.url.includes('cursor:grab')) as TestWindow
		expect(controls.url).not.toContain('<i ')
		await hover(380, 222)
		click(button('Close panel'), 25, 10)
		expect(changed).not.toHaveBeenCalled()
		click(button('Close panel'))
		expect(changed).toHaveBeenCalledWith({ kind: 'closed', keys: ['p'] })
		board.clear()
	})

	it('stays while the pointer is by it and goes beyond that', async () => {
		const board = new LiveBoard()
		await board.draw(display, panel([300, 200], [460, 244]), screenSized)
		await hover(380, 222)
		// The button begins 4 points left of the panel, and is held onto 3 points further.
		await hover(293, 193)
		expect(button('Close panel').isVisible()).toBe(true)
		await hover(292, 193)
		expect(button('Close panel').isVisible()).toBe(false)
		// Away from the panel it does not come up again by itself.
		await hover(296, 196)
		expect(button('Close panel').isVisible()).toBe(false)
		board.clear()
	})

	it('goes along while the panel is dragged', async () => {
		const board = new LiveBoard()
		await board.draw(display, panel([300, 200], [460, 244]), screenSized)
		const controls = fake.windows.find((w) => w.url.includes('cursor:grab')) as TestWindow
		await hover(380, 222)
		controls.webContents.emit(
			'input-event',
			{},
			{ type: 'mouseDown', x: 80, y: 22, button: 'left' },
		)
		await hover(400, 232)
		expect(button('Close panel').bounds).toMatchObject({ x: 316, y: 206 })
		board.clear()
	})
})

describe('the close button of ink', () => {
	const below = {
		...display,
		workArea: { x: 0, y: 25, width: 800, height: 425 },
	} as Display
	const stroke = {
		kind: 'stroke',
		layer: 'ink',
		color: '#000',
		width: 2,
		speed: 100,
		points: [[0, 0]],
	} as const

	/** A board whose page says it holds one drawing: this box, first painted at this point. */
	async function drawn(box: number[], painted: [number, number], changed = vi.fn()) {
		fake.run.mockImplementation((script: string) =>
			Promise.resolve(
				script.startsWith('window.__ink(')
					? [[1, ...box, [box], painted]]
					: script.includes('Erase')
						? []
						: true,
			),
		)
		const board = new LiveBoard(changed)
		expect(await board.ink(below, [stroke as never])).toBe(true)
		return board
	}

	it.each([
		['in the open', [280, 190, 400, 230], [300, 200], [280, 180]],
		['at the top left corner', [0, 0, 120, 60], [3, 3], [12, 37]],
		['at the bottom right corner', [700, 400, 800, 450], [799, 449], [768, 418]],
		['at the left edge', [0, 200, 120, 240], [8, 210], [12, 190]],
	] as const)(
		'stands up and left of the first painted point, inside the usable screen: %s',
		async (_name, box, painted, [x, y]) => {
			const board = await drawn([...box], [...painted])
			await hover((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
			expect(button('Erase this drawing').bounds).toEqual({ x, y, width: 20, height: 20 })
			board.clear()
		},
	)

	it('stays on the way to a button that stands away from its ink', async () => {
		const changed = vi.fn()
		const board = await drawn([0, 0, 120, 14], [3, 3], changed)
		await hover(60, 8)
		const eraser = button('Erase this drawing')
		// Below the drawing and its margin, above the button.
		await hover(14, 30)
		expect(eraser.isVisible()).toBe(true)
		await hover(20, 45)
		click(eraser)
		expect(changed).toHaveBeenCalledWith({ kind: 'erased', keys: [] })
		board.clear()
	})

	it('goes once the pointer leaves it and the ink', async () => {
		const board = await drawn([280, 190, 400, 230], [300, 200])
		await hover(340, 210)
		await hover(340, 300)
		expect(button('Erase this drawing').isVisible()).toBe(false)
		board.clear()
	})
})
