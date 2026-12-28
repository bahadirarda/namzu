import type { ScreenArea } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import { readSelection } from './capture-overlay.js'
import {
	PICTURE_PROBLEMS,
	type Picture,
	type Rect,
	type ScreenDisplay,
	ScreenPicture,
	type ScreenPictureDeps,
	type Selection,
	pictureWindows,
	pixelRect,
} from './screen-picture.js'

/**
 * A screenshot for Quick Entry: of the window in front or of what the person points at, never of an
 * application on the Denied apps list, and not at all where that cannot be promised.
 */

vi.mock('electron', () => ({ BrowserWindow: class {}, ipcMain: {}, screen: {} }))

const display: ScreenDisplay = { id: 1, bounds: { x: 0, y: 0, width: 200, height: 100 } }
const area = (app: string, bounds: Rect): ScreenArea => ({ app, bounds }) as ScreenArea
const EDITOR = area('Editor', { x: 0, y: 0, width: 150, height: 90 })
const BANK = area('Bank', { x: 100, y: 0, width: 40, height: 40 })

/** A BGRA picture whose every pixel is white until something paints it. */
function picture(width: number, height: number, bitmap?: Buffer): Picture {
	const pixels = bitmap ?? Buffer.alloc(width * height * 4, 255)
	return {
		isEmpty: () => false,
		getSize: () => ({ width, height }),
		crop: (rect) => picture(rect.width, rect.height),
		toBitmap: () => Buffer.from(pixels),
		toPNG: () => Buffer.from(pixels),
		toJPEG: () => Buffer.alloc(0),
	}
}

function screen(over: Partial<ScreenPictureDeps> & { areas?: () => ScreenArea[] } = {}) {
	const { areas = () => [EDITOR], ...deps } = over
	const restore = vi.fn()
	const taken = vi.fn(async () => picture(200, 100))
	const shots = new ScreenPicture({
		reader: () => ({ read: async () => areas(), close: async () => {} }),
		denied: async () => [],
		own: () => ['Namzu'],
		displays: () => [display],
		toDip: (bounds) => [bounds],
		permitted: () => true,
		grab: taken,
		conceal: () => ({ intact: () => true, restore }),
		settle: async () => {},
		select: async () => undefined,
		fromBitmap: (bitmap, size) => picture(size.width, size.height, bitmap),
		now: () => new Date(2026, 11, 28, 9, 5, 7),
		...deps,
	})
	return { shots, restore, taken }
}

const pixel = (bytes: Uint8Array, width: number, x: number, y: number) => bytes[(y * width + x) * 4]

it('names the window in front past Namzu’s own and the system’s parts', async () => {
	const { shots } = screen({
		areas: () => [
			area('Namzu', display.bounds),
			area('Dock', display.bounds),
			area('Tooltip', { x: 0, y: 0, width: 60, height: 20 }),
			area('Editor.exe', EDITOR.bounds),
		],
	})
	expect(await shots.front()).toBe('Editor')
})

it('takes the window that was offered, and nothing when it is no longer there', async () => {
	const { shots, restore } = screen({
		areas: () => [area('Chat', EDITOR.bounds), EDITOR],
	})
	expect(await shots.take('window', 'Editor')).toMatchObject({
		name: 'Screenshot of Editor 09.05.07.png',
	})
	expect(restore).toHaveBeenCalled()
	expect(await shots.take('window', 'Closed')).toEqual({ problem: PICTURE_PROBLEMS.noWindow })
})

it('paints a listed application black and leaves the rest', async () => {
	const { shots } = screen({
		areas: () => [BANK, EDITOR],
		denied: async () => ['Bank'],
	})
	const answer = (await shots.take('window', 'Editor')) as { bytes: Uint8Array }
	expect(pixel(answer.bytes, 150, 110, 10)).toBe(0)
	expect(pixel(answer.bytes, 150, 10, 10)).toBe(255)
})

it('takes nothing of a listed application', async () => {
	const { shots, taken } = screen({
		areas: () => [BANK],
		denied: async () => ['Bank'],
		select: async () => ({ displayId: 1, rect: { x: 110, y: 10, width: 10, height: 10 } }),
	})
	expect(await shots.front()).toBeUndefined()
	expect(await shots.take('window')).toEqual({ problem: PICTURE_PROBLEMS.noWindow })
	expect(taken).not.toHaveBeenCalled()
	expect(await shots.take('area')).toEqual({ problem: PICTURE_PROBLEMS.listed })
})

it('takes no picture where the list or the windows cannot be read', async () => {
	const denied = screen({
		denied: async () => {
			throw new Error('unreadable')
		},
	})
	expect(await denied.shots.take('area')).toEqual({ problem: PICTURE_PROBLEMS.denied })
	const blind = screen({ reader: () => undefined, denied: async () => ['Bank'] })
	expect(await blind.shots.take('area')).toEqual({ problem: PICTURE_PROBLEMS.windows })
	expect(denied.taken).not.toHaveBeenCalled()
	expect(blind.taken).not.toHaveBeenCalled()
})

it('asks for access before anything else', async () => {
	const { shots, taken } = screen({ permitted: () => false })
	expect(await shots.take('window')).toEqual({ permission: true })
	expect(taken).not.toHaveBeenCalled()
})

it('refuses a picture when a listed window keeps moving under it', async () => {
	let x = 0
	const { shots } = screen({
		areas: () => [area('Bank', { x: x++, y: 0, width: 40, height: 40 }), EDITOR],
		denied: async () => ['Bank'],
	})
	expect(await shots.take('window', 'Editor')).toEqual({ problem: PICTURE_PROBLEMS.moving })
})

it('refuses the window that was clicked once it has moved', async () => {
	let bounds = EDITOR.bounds
	const clicked: Selection = {
		displayId: 1,
		rect: EDITOR.bounds,
		app: 'Editor',
		window: EDITOR.bounds,
	}
	const { shots } = screen({
		areas: () => [area('Editor', bounds)],
		select: async () => {
			bounds = { ...bounds, x: 30 }
			return clicked
		},
	})
	expect(await shots.take('area')).toEqual({ problem: PICTURE_PROBLEMS.gone })
})

it('does not take another display for one that was unplugged', async () => {
	const { shots, taken } = screen({
		select: async () => ({ displayId: 2, rect: display.bounds }),
	})
	expect(await shots.take('area')).toEqual({ problem: PICTURE_PROBLEMS.failed })
	expect(taken).not.toHaveBeenCalled()
})

it('puts the windows back when the person lets go of the selection', async () => {
	const escaped = screen({ select: async () => undefined })
	expect(await escaped.shots.take('area')).toEqual({})
	const left = screen({ select: async () => 'left' })
	expect(await left.shots.take('area')).toEqual({ left: true })
	for (const one of [escaped, left]) {
		expect(one.restore).toHaveBeenCalled()
		expect(one.taken).not.toHaveBeenCalled()
	}
})

it('cuts at the picture’s own scale, inside its edges', () => {
	const second = { id: 2, bounds: { x: 1000, y: 0, width: 100, height: 100 } }
	const size = { width: 150, height: 150 }
	expect(pixelRect({ x: 1010, y: 10, width: 20, height: 20 }, second, size)).toEqual({
		x: 15,
		y: 15,
		width: 30,
		height: 30,
	})
	expect(pixelRect({ x: 990, y: 90, width: 500, height: 500 }, second, size)).toEqual({
		x: 0,
		y: 135,
		width: 150,
		height: 15,
	})
})

it('keeps an unnamed window covered where a list applies', () => {
	const unnamed = [area('', EDITOR.bounds)]
	const options = { own: [], toDip: (bounds: Rect) => [bounds] }
	expect(pictureWindows(unnamed, { ...options, denied: ['Bank'] })).toMatchObject([
		{ denied: true },
	])
	expect(pictureWindows(unnamed, { ...options, denied: [] })).toMatchObject([{ denied: false }])
})

describe('what the person pointed at', () => {
	const windows = [
		{ app: 'Bank', bounds: BANK.bounds, denied: true },
		{ app: 'Editor', bounds: { x: 150, y: 50, width: 100, height: 100 }, denied: false },
	]
	const on = { id: 3, bounds: { x: 0, y: 0, width: 200, height: 100 } }

	it('is the clicked window, as much of it as this display shows', () => {
		expect(readSelection({ window: 1 }, on, windows)).toEqual({
			displayId: 3,
			rect: { x: 150, y: 50, width: 50, height: 50 },
			app: 'Editor',
			window: windows[1]?.bounds,
		})
	})

	it('is the whole screen for a click on no window, and nothing for a listed one', () => {
		expect(readSelection({ window: -1 }, on, windows)).toEqual({ displayId: 3, rect: on.bounds })
		expect(readSelection({ window: 0 }, on, windows)).toBeUndefined()
	})

	it('keeps a drag on the display, and refuses what is not a rectangle', () => {
		expect(readSelection({ rect: { x: -20, y: 90, width: 60, height: 60 } }, on, windows)).toEqual({
			displayId: 3,
			rect: { x: 0, y: 90, width: 40, height: 10 },
		})
		for (const value of [
			null,
			{},
			{ rect: { x: 0, y: 0, width: Number.NaN, height: 1 } },
			{ rect: { x: 500, y: 0, width: 10, height: 10 } },
		])
			expect(readSelection(value, on, windows)).toBeUndefined()
	})
})
