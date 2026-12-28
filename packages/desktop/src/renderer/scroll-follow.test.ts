import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	createAutoScrollMark,
	createReaderInput,
	earlierThreshold,
	readScroll,
	readsHere,
	returnsToLatest,
	risesInside,
	transcriptRows,
	wantsEarlier,
	wheelGoesUp,
} from './scroll-follow.js'

describe('createAutoScrollMark', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(1_000)
	})
	afterEach(() => vi.useRealTimers())

	it('recognises the echo of a programmatic scroll once', () => {
		const mark = createAutoScrollMark()
		mark.mark(500)
		expect(mark.consume(500)).toBe(true)
		expect(mark.consume(500)).toBe(false)
	})

	it('allows a pixel of rounding and no more', () => {
		const mark = createAutoScrollMark()
		mark.mark(500)
		expect(mark.consume(499.5)).toBe(true)
		mark.mark(500)
		expect(mark.consume(480)).toBe(false)
	})

	it('treats a scroll to another place as the reader, and keeps the mark for the echo that follows', () => {
		const mark = createAutoScrollMark()
		mark.mark(500)
		expect(mark.consume(120)).toBe(false)
		expect(mark.consume(500)).toBe(true)
	})

	it('lets a mark expire, so an unanswered one cannot hide a later reader scroll', () => {
		const mark = createAutoScrollMark(250)
		mark.mark(500)
		vi.advanceTimersByTime(251)
		expect(mark.consume(500)).toBe(false)
	})

	it('uses the newest mark when the code scrolls twice before the event', () => {
		const mark = createAutoScrollMark()
		mark.mark(500)
		mark.mark(560)
		expect(mark.consume(560)).toBe(true)
	})
})

describe('coming back to the newest words', () => {
	const at = (
		from: number,
		top: number,
		more: Partial<Parameters<typeof returnsToLatest>[0]> = {},
	) => returnsToLatest({ from, top, end: 1_000, paintedEnd: 1_000, askedForEnd: false, ...more })

	it('takes a move down that reaches the end, not one that only comes near it', () => {
		expect(at(400, 1_000)).toBe(true)
		expect(at(400, 999)).toBe(true)
		expect(at(400, 980)).toBe(false)
		expect(at(400, 952)).toBe(false)
	})

	it('takes the end as it was painted, with words landed under it since', () => {
		expect(at(400, 1_000, { end: 1_300 })).toBe(true)
		expect(at(400, 900, { end: 1_300 })).toBe(false)
	})

	it('takes any move down after the end was asked for by key', () => {
		expect(at(400, 500, { askedForEnd: true })).toBe(true)
	})

	it('never takes a move up, or none', () => {
		expect(at(1_000, 999)).toBe(false)
		expect(at(1_000, 1_000)).toBe(false)
		expect(at(1_000, 500, { askedForEnd: true })).toBe(false)
	})
})

describe('a wheel that says the reader is going up', () => {
	const wheel = (deltaY: number, deltaX = 0, ctrlKey = false) => ({ deltaX, deltaY, ctrlKey })

	it('is one that turns up, however little, where there is somewhere to go', () => {
		expect(wheelGoesUp(wheel(-3), 200)).toBe(true)
		expect(wheelGoesUp(wheel(-3), 0)).toBe(false)
		expect(wheelGoesUp(wheel(40), 200)).toBe(false)
	})

	it('is not a sideways swipe or a pinch', () => {
		expect(wheelGoesUp(wheel(-10, 30), 200)).toBe(false)
		expect(wheelGoesUp(wheel(-10, 0, true), 200)).toBe(false)
	})
})

describe('whose scroll it is', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(1_000)
	})
	afterEach(() => vi.useRealTimers())

	it('is the reader only for a moment after a wheel, touch or key', () => {
		const input = createReaderInput()
		expect(input.recent()).toBe(false)
		input.touch()
		expect(input.recent()).toBe(true)
		vi.advanceTimersByTime(299)
		expect(input.recent()).toBe(true)
		vi.advanceTimersByTime(2)
		expect(input.recent()).toBe(false)
	})
	it('stays the reader while a pointer is held on the scrollbar, and for a moment after', () => {
		const input = createReaderInput()
		input.hold()
		vi.advanceTimersByTime(5_000)
		expect(input.recent()).toBe(true)
		input.release()
		vi.advanceTimersByTime(301)
		expect(input.recent()).toBe(false)
	})
	it('does not become the reader when a pointer comes up with no press on the scrollbar', () => {
		const input = createReaderInput()
		input.release()
		expect(input.recent()).toBe(false)
	})
	it('stays the reader through a fling after the finger lifts, then stops', () => {
		const input = createReaderInput()
		input.touch(1_500)
		vi.advanceTimersByTime(1_700)
		expect(input.recent()).toBe(true)
		vi.advanceTimersByTime(200)
		expect(input.recent()).toBe(false)
	})
	it('keeps following and pins again when the browser moved the view', () => {
		expect(
			readScroll({ following: true, atLatest: false, movedUp: true, fromReader: false }),
		).toEqual({ follow: true, repin: true })
	})
	it('does not pin a view the reader already left', () => {
		expect(
			readScroll({ following: false, atLatest: false, movedUp: true, fromReader: false }),
		).toEqual({ follow: false, repin: false })
	})
	it('stops following when the reader scrolls up', () => {
		expect(
			readScroll({ following: true, atLatest: false, movedUp: true, fromReader: true }),
		).toEqual({ follow: false, repin: false })
	})
	it('leaves following alone when the reader scrolls down but not to the end', () => {
		expect(
			readScroll({ following: true, atLatest: false, movedUp: false, fromReader: true }),
		).toEqual({ follow: true, repin: false })
	})
	it('follows when the scroll lands at the end', () => {
		expect(
			readScroll({ following: false, atLatest: true, movedUp: false, fromReader: true }),
		).toEqual({ follow: true, repin: false })
	})
})

describe('a press on the words of a row', () => {
	/** An element inside the ancestors named; `matches` says it is a row itself. */
	const target = (inside: readonly string[], row = false) => ({
		closest: (selectors: string) =>
			inside.some((name) =>
				selectors === transcriptRows ? name === 'row' : selectors.split(', ').includes(name),
			) || null,
		matches: (selectors: string) => row && selectors === transcriptRows,
	})

	it('says the reader is reading there', () => {
		expect(readsHere(target(['row']))).toBe(true)
	})

	it.each(['a', 'button', 'summary', '[role="button"]', '[aria-expanded]', '.working'])(
		'but not on %s, which does what it says',
		(name) => {
			expect(readsHere(target(['row', name]))).toBe(false)
		},
	)

	it('nor outside any row', () => {
		expect(readsHere(target([]))).toBe(false)
	})

	it('counts Enter or Space only with a row itself focused', () => {
		expect(readsHere(target(['row'], true), 'Enter')).toBe(true)
		expect(readsHere(target(['row'], true), ' ')).toBe(true)
		expect(readsHere(target(['row'], false), 'Enter')).toBe(false)
		expect(readsHere(target(['row'], true), 'a')).toBe(false)
	})
})

describe('how near the top the earlier page is read', () => {
	it('is two fifths of what can be scrolled, between 1200 and 6000 pixels', () => {
		expect(earlierThreshold(1_000, 800)).toBe(1_200)
		expect(earlierThreshold(10_800, 800)).toBe(4_000)
		expect(earlierThreshold(100_000, 800)).toBe(6_000)
	})
})

describe('whether going up reads the earlier page', () => {
	const history = { remaining: 40, loading: false }
	const view = { scrollTop: 100, scrollHeight: 4_000, clientHeight: 800 }

	it('does near the top while there is more to read', () => {
		expect(wantsEarlier(history, view)).toBe(true)
		expect(wantsEarlier(history, { ...view, scrollTop: 2_000 })).toBe(false)
		expect(wantsEarlier({ ...history, remaining: 0 }, view)).toBe(false)
	})

	it('not while a page is on its way, nor by itself after a failure', () => {
		expect(wantsEarlier({ ...history, loading: true }, view)).toBe(false)
		expect(wantsEarlier({ ...history, failed: 'no' }, view)).toBe(false)
	})
})

describe('a wheel or an Up key inside the conversation', () => {
	const box = (scrollTop: number, parentElement: Element | null) =>
		({ scrollTop, parentElement }) as unknown as Element

	it('belongs to a box that can still go up, not to the conversation', () => {
		const scroller = box(0, null)
		const output = box(40, box(0, scroller))
		expect(risesInside(box(0, output), scroller)).toBe(true)
		expect(risesInside(box(0, box(0, scroller)), scroller)).toBe(false)
		expect(risesInside(scroller, scroller)).toBe(false)
	})
})
