import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FRONT_FIRST_LIMIT_MS, FrontFirst, isPress } from './front-first.js'

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

/** A start with these panes, and how often what waited was let go. */
function start(...panes: [pane: string, path: string][]) {
	const front = new FrontFirst()
	const released = vi.fn()
	void front.released.then(released)
	front.begin(panes.map(([pane, path]) => ({ pane, path })))
	const times = async () => {
		await vi.advanceTimersByTimeAsync(0)
		return released.mock.calls.length
	}
	return { front, times }
}

describe('what a start lets go', () => {
	it('waits for the conversation on screen, and only with the folders nobody looks at', async () => {
		const { front, times } = start(['main', '/front'])
		expect(await times()).toBe(0)
		expect([front.holds('/front'), front.holds('/other')]).toEqual([false, true])
		front.paneDone('main')
		expect(await times()).toBe(1)
		expect(front.holds('/other')).toBe(false)
	})

	it('holds nothing when no conversation is in front', async () => {
		const { front, times } = start()
		expect(await times()).toBe(1)
		expect(front.waiting).toBe(false)
	})

	it('waits for every pane', async () => {
		const { front, times } = start(['left', '/a'], ['right', '/b'])
		front.paneDone('left')
		front.paneDone('left')
		front.paneDone('unknown')
		expect(await times()).toBe(0)
		front.paneDone('right')
		expect(await times()).toBe(1)
	})

	it('goes on when the folder in front cannot be read, and waits for the panes that still can', async () => {
		const one = start(['main', '/gone'])
		one.front.cannotRead('/other')
		expect(await one.times()).toBe(0)
		one.front.cannotRead('/gone')
		expect(await one.times()).toBe(1)

		const two = start(['left', '/gone'], ['below', '/gone'], ['right', '/b'])
		two.front.cannotRead('/gone')
		expect(await two.times()).toBe(0)
		two.front.paneDone('right')
		expect(await two.times()).toBe(1)
	})

	it('goes on at the limit though no window ever answers', async () => {
		const { front, times } = start(['main', '/front'])
		await vi.advanceTimersByTimeAsync(FRONT_FIRST_LIMIT_MS - 1)
		expect(await times()).toBe(0)
		await vi.advanceTimersByTimeAsync(1)
		expect(await times()).toBe(1)
		expect(front.waiting).toBe(false)
	})

	it('goes on at once when asked, once, and leaves no timer behind', async () => {
		const { front, times } = start(['main', '/front'])
		front.release()
		front.release()
		front.paneDone('main')
		front.cannotRead('/front')
		expect(await times()).toBe(1)
		expect(vi.getTimerCount()).toBe(0)
	})

	it('stays let go when the press comes before the panes are known', async () => {
		const front = new FrontFirst()
		expect(front.holds('/other')).toBe(true)
		front.release()
		front.begin([{ pane: 'main', path: '/front' }])
		await front.released
		expect(front.waiting).toBe(false)
		expect(vi.getTimerCount()).toBe(0)
	})
})

describe('a press of the person', () => {
	it('is a click or a touch, not a move', () => {
		expect(isPress({ type: 'mouseDown' })).toBe(true)
		expect(isPress({ type: 'touchStart' })).toBe(true)
		for (const type of ['mouseMove', 'mouseEnter', 'mouseWheel', 'mouseUp'] as const)
			expect(isPress({ type })).toBe(false)
	})

	it('is a key that types nothing', () => {
		const key = (key: string, extra = {}) => isPress({ type: 'keyDown', key, ...extra })
		for (const name of ['Enter', 'Escape', 'Tab', 'ArrowDown', 'F5', 'PageUp'])
			for (const type of ['keyDown', 'rawKeyDown'])
				expect(isPress({ type, key: name }), name).toBe(true)
		expect(key('k', { meta: true })).toBe(true)
		expect(key('k', { control: true })).toBe(true)
		for (const name of ['a', 'A', ' ', '!', 'ğ', '你', 'Backspace', 'Delete', 'Shift', 'Dead'])
			expect(key(name), name).toBe(false)
		// The start of a shortcut asks for nothing yet, and AltGr writes a sign with Control held.
		for (const name of ['Meta', 'Control', 'Alt'])
			expect(key(name, { meta: true }), name).toBe(false)
		expect(key('@', { control: true, alt: true })).toBe(false)
		expect(isPress({ type: 'keyUp', key: 'Enter' })).toBe(false)
		expect(isPress({ type: 'char' })).toBe(false)
	})
})
