import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readingEvent } from './scroll-follow.js'
import { jumpRest, jumpToRow, ownMessageStep, replyRow, stepFrom } from './transcript-jump.js'

describe('stepping between the person’s own messages', () => {
	it('goes back to the one above the top edge, then the one before it', () => {
		expect(ownMessageStep([-900, -400, 300], 'previous')).toBe(1)
		expect(ownMessageStep([-500, 0, 700], 'previous')).toBe(0)
		expect(ownMessageStep([0, 400], 'previous')).toBeUndefined()
	})

	it('goes on to the one after the last at or above the top edge', () => {
		expect(ownMessageStep([-500, 0, 700], 'next')).toBe(2)
		expect(ownMessageStep([-900, -400, 300], 'next')).toBe(2)
		expect(ownMessageStep([-900, -400], 'next')).toBeUndefined()
	})

	it('takes the first from above them all, and nothing where there is none', () => {
		expect(ownMessageStep([200, 600], 'next')).toBe(0)
		expect(ownMessageStep([200, 600], 'previous')).toBe(0)
		expect(ownMessageStep([], 'previous')).toBeUndefined()
	})
})

describe('finding the reply a name leads to', () => {
	const rows = (...parts: (string | undefined)[]) =>
		({
			querySelectorAll: () =>
				parts.map((textPart) => ({
					dataset: textPart ? { textPart } : {},
					// A part named "note" stands inside the work.
					closest: () => (textPart === 'note' ? {} : null),
				})),
		}) as unknown as Element

	it('takes the part named, or the only reply read back without one', () => {
		vi.stubGlobal('CSS', { escape: (value: string) => value })
		// Pinned from the last part's buttons, it starts at the answer's first words.
		expect(replyRow(rows('note', 'p1', 'p2'), { id: 'a', part: 'p2' })?.dataset.textPart).toBe('p1')
		expect(replyRow(rows('note'), { id: 'a', part: 'note' })?.dataset.textPart).toBe('note')
		expect(replyRow(rows(undefined), { id: 'a', part: 'p1' })).toBeDefined()
		expect(replyRow(rows('p2'), { id: 'a', part: 'p1' })).toBeUndefined()
		vi.unstubAllGlobals()
	})
})

describe('bringing a message into view', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	/** A box 600 high over 4000 of words, and a row that stands `at` in them. */
	function box(scrollTop: number, at: number) {
		const scrolled: ScrollToOptions[] = []
		const said: string[] = []
		let rowAt = at
		const listeners = new Map<string, () => void>()
		const scroller = {
			scrollTop,
			scrollHeight: 4000,
			clientHeight: 600,
			getBoundingClientRect: () => ({ top: 100 }),
			scrollTo(options: ScrollToOptions) {
				scrolled.push(options)
				Object.assign(this, { scrollTop: options.top ?? 0 })
			},
			addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
			removeEventListener: (type: string) => listeners.delete(type),
		} as unknown as HTMLElement
		const row = {
			isConnected: true,
			getBoundingClientRect: () => ({ top: 100 + rowAt - scroller.scrollTop }),
			dispatchEvent: (event: Event) => said.push(event.type) > 0,
		} as unknown as HTMLElement
		return {
			scroller,
			row,
			scrolled,
			said,
			listeners,
			grow: (by: number) => {
				rowAt += by
			},
		}
	}

	it('rests it under the top edge, smoothly when near and at once when far', () => {
		const near = box(1000, 1300)
		jumpToRow(near.scroller, near.row, { calm: false })
		expect(near.scrolled).toEqual([{ top: 1300 - jumpRest, behavior: 'smooth' }])
		expect(near.said).toEqual([readingEvent])

		const far = box(3000, 200)
		jumpToRow(far.scroller, far.row, { calm: false })
		expect(far.scrolled).toEqual([{ top: 200 - jumpRest, behavior: 'auto' }])

		const calm = box(1000, 1300)
		jumpToRow(calm.scroller, calm.row, { calm: true })
		expect(calm.scrolled[0]?.behavior).toBe('auto')
	})

	it('leaves the view alone once the reader has taken it', () => {
		const taken = box(3000, 200)
		jumpToRow(taken.scroller, taken.row, { calm: false })
		taken.listeners.get('wheel')?.()
		taken.grow(300)
		vi.advanceTimersByTime(350)
		expect(taken.scrolled).toHaveLength(1)
	})

	it('leaves the view where the reader has since taken it', () => {
		const gone = box(3000, 200)
		jumpToRow(gone.scroller, gone.row, { calm: false, over: () => true })
		gone.grow(300)
		vi.advanceTimersByTime(350)
		expect(gone.scrolled).toHaveLength(1)
	})

	it('puts it right once when the words above took another height', () => {
		const moved = box(3000, 200)
		jumpToRow(moved.scroller, moved.row, { calm: false })
		moved.grow(300)
		vi.advanceTimersByTime(350)
		expect(moved.scrolled.at(-1)).toEqual({ top: 500 - jumpRest })
		expect(moved.scrolled).toHaveLength(2)
	})
})

describe('stepping on from the message the last step went to', () => {
	it('goes one further each time, where places on screen no longer tell them apart', () => {
		expect([stepFrom(2, 5, 'next'), stepFrom(3, 5, 'next'), stepFrom(4, 5, 'next')]).toEqual([
			3,
			4,
			undefined,
		])
		expect([stepFrom(1, 5, 'previous'), stepFrom(0, 5, 'previous')]).toEqual([0, undefined])
	})
})
