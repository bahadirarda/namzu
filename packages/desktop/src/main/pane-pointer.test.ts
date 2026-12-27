import type { BrowserWindow, WebContentsView } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PanePointer, glideMs, pointerAction } from './pane-pointer.js'

/** The arrow that shows where Namzu presses: what it says, where it lies and when it gets there. */

type Rect = { x: number; y: number; width: number; height: number }

const page = { x: 100, y: 50, width: 400, height: 300 }

function setup(reducedMotion = false) {
	const listeners = new Map<string, (...args: never[]) => void>()
	const run: string[] = []
	let bounds: Rect = { x: 0, y: 0, width: 0, height: 0 }
	const view = {
		webContents: {
			setWindowOpenHandler: () => {},
			on: (event: string, listener: (...args: never[]) => void) => listeners.set(event, listener),
			loadURL: () => Promise.resolve(),
			executeJavaScript: (code: string) => {
				run.push(code)
				return Promise.resolve()
			},
			isDestroyed: () => false,
			close: () => {},
		},
		setBackgroundColor: () => {},
		setBounds: (value: Rect) => {
			bounds = value
		},
		getBounds: () => bounds,
	}
	const children: unknown[] = []
	const pointer = new PanePointer({
		window: {
			isDestroyed: () => false,
			contentView: {
				addChildView: (child: unknown) => children.push(child),
				removeChildView: (child: unknown) => children.splice(children.indexOf(child), 1),
			},
		} as unknown as BrowserWindow,
		view: () => view as unknown as WebContentsView,
		reducedMotion: () => reducedMotion,
	})
	const sendInputEvent = vi.fn()
	const contents = {
		isDestroyed: () => false,
		sendInputEvent,
	} as unknown as WebContentsView['webContents']
	const act = (x: number, y: number, kind: 'press' | 'move' = 'press') =>
		pointer.act({ contents, bounds: page, factor: 2 }, { kind, x, y })
	/** Whether a promise has settled by now, without letting it wait for anything. */
	const settledNow = (promise: Promise<void>) => {
		const state = { done: false }
		void promise.then(() => {
			state.done = true
		})
		return state
	}
	const mouse = (type: string, more: Record<string, unknown> = {}) => {
		const event = { preventDefault: vi.fn() }
		listeners.get('before-mouse-event')?.(event as never, { type, x: 5, y: 6, ...more } as never)
		return event
	}
	return {
		pointer,
		children,
		view,
		run,
		sendInputEvent,
		act,
		settledNow,
		mouse,
		shown: () => children.includes(view),
		bounds: () => bounds,
	}
}

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

describe('what a call of Namzu’s shows', () => {
	it('names the act and its place', () => {
		const at = { x: 3, y: 4 }
		const mouse = (type: string, more = {}) =>
			pointerAction('Input.dispatchMouseEvent', { type, ...at, ...more })
		expect(mouse('mousePressed')).toEqual({ kind: 'press', ...at })
		expect(mouse('mouseMoved')).toEqual({ kind: 'move', ...at })
		expect(mouse('mouseMoved', { buttons: 1 })).toEqual({ kind: 'drag', ...at })
		expect(mouse('mouseWheel')).toEqual({ kind: 'scroll', ...at })
		expect(pointerAction('Input.insertText', { text: 'a' })).toEqual({ kind: 'type' })
		expect(pointerAction('Input.dispatchKeyEvent', { type: 'keyDown', text: 'a' })).toEqual({
			kind: 'type',
		})
		expect(pointerAction('Input.dispatchKeyEvent', { type: 'rawKeyDown' })).toEqual({ kind: 'key' })
	})

	it('shows nothing for what a person could not see', () => {
		expect(
			pointerAction('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1, y: 1 }),
		).toBeUndefined()
		expect(pointerAction('Input.dispatchKeyEvent', { type: 'keyUp' })).toBeUndefined()
		expect(pointerAction('Input.dispatchMouseEvent', { type: 'mousePressed' })).toBeUndefined()
		expect(pointerAction('Runtime.evaluate', { expression: '1' })).toBeUndefined()
	})

	it('glides longer for farther, between the shortest and the longest', () => {
		expect(glideMs(0)).toBe(0)
		expect(glideMs(2)).toBe(140)
		expect(glideMs(100)).toBeGreaterThan(140)
		expect(glideMs(100)).toBeLessThan(250)
		expect(glideMs(100_000)).toBe(250)
	})
})

describe('the arrow over the page', () => {
	it('is at its first place at once, and later arrives before a press is let through', async () => {
		const at = setup()
		const first = at.settledNow(at.act(10, 10))
		await vi.advanceTimersByTimeAsync(0)
		expect(first.done).toBe(true)
		const second = at.settledNow(at.act(150, 100))
		await vi.advanceTimersByTimeAsync(100)
		expect(second.done).toBe(false)
		await vi.advanceTimersByTimeAsync(250)
		expect(second.done).toBe(true)
		// Its words go left of it, where they would have run off the page.
		expect(at.bounds()).toEqual({ x: 100 + 300 - 196, y: 50 + 200 - 24, width: 220, height: 64 })
		// At rest it is small, and its tip still at the page's point.
		await vi.advanceTimersByTimeAsync(1_000)
		expect(at.bounds()).toEqual({ x: 100 + 300 - 24, y: 50 + 200 - 24, width: 48, height: 48 })
	})

	it('does not travel for a person who asks for less motion', async () => {
		const at = setup(true)
		await at.act(10, 10)
		const second = at.settledNow(at.act(150, 100))
		await vi.advanceTimersByTimeAsync(0)
		expect(second.done).toBe(true)
	})

	it('never reaches past the page, where it would take the person’s presses', async () => {
		const at = setup()
		for (const [x, y] of [
			[0, 0],
			[199, 149],
			[5_000, 5_000],
		] as const) {
			await vi.advanceTimersByTimeAsync(0)
			const done = at.act(x, y)
			await vi.advanceTimersByTimeAsync(600)
			await done
			const view = at.bounds()
			expect(view.x).toBeGreaterThanOrEqual(page.x)
			expect(view.y).toBeGreaterThanOrEqual(page.y)
			expect(view.x + view.width).toBeLessThanOrEqual(page.x + page.width)
			expect(view.y + view.height).toBeLessThanOrEqual(page.y + page.height)
		}
	})

	it('lets go of the input waiting for it when it is taken off', async () => {
		const at = setup()
		await at.act(10, 10)
		const waiting = at.settledNow(at.act(150, 100))
		at.pointer.hide()
		await vi.advanceTimersByTimeAsync(0)
		expect(waiting.done).toBe(true)
		expect(at.shown()).toBe(false)
	})

	it('gives the person’s press to the page under it, and leaves after the release', async () => {
		const at = setup()
		await at.act(50, 50)
		const view = at.bounds()
		expect(at.mouse('mouseDown', { button: 'left' }).preventDefault).toHaveBeenCalled()
		expect(at.shown()).toBe(true)
		at.mouse('mouseUp', { button: 'left' })
		expect(at.sendInputEvent.mock.calls.map(([event]) => [event.type, event.x, event.y])).toEqual([
			['mouseDown', view.x - page.x + 5, view.y - page.y + 6],
			['mouseUp', view.x - page.x + 5, view.y - page.y + 6],
		])
		expect(at.shown()).toBe(false)
	})

	it('steps aside for the person’s pointer at rest, but not while it glides', async () => {
		const at = setup()
		await at.act(10, 10)
		const done = at.act(150, 100)
		await vi.advanceTimersByTimeAsync(20)
		at.mouse('mouseMove')
		expect(at.shown()).toBe(true)
		await vi.advanceTimersByTimeAsync(600)
		await done
		at.mouse('mouseMove')
		expect(at.shown()).toBe(false)
		expect(at.sendInputEvent).not.toHaveBeenCalled()
	})

	it('leaves ten seconds after the last act', async () => {
		const at = setup()
		await at.act(10, 10)
		await vi.advanceTimersByTimeAsync(9_000)
		expect(at.shown()).toBe(true)
		await vi.advanceTimersByTimeAsync(2_000)
		expect(at.shown()).toBe(false)
	})
})
