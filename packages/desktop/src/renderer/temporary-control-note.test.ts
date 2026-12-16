import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TemporaryControlNote, TemporaryNoteTimer } from './temporary-control-note.js'

afterEach(() => vi.useRealTimers())

describe('TemporaryControlNote', () => {
	it('keeps the children in a layout-transparent, labelled focus and hover target', () => {
		const html = renderToStaticMarkup(
			createElement(TemporaryControlNote, {
				label: 'Temporary reply',
				durationMs: 2_000,
				children: createElement('p', null, 'The reply text'),
			} as Parameters<typeof TemporaryControlNote>[0]),
		)
		expect(html).toContain('aria-label="Temporary reply"')
		expect(html).toContain('display:contents')
		expect(html).toContain('The reply text')
	})

	it('dismisses after the wall-clock duration', () => {
		vi.useFakeTimers()
		const dismiss = vi.fn()
		const timer = new TemporaryNoteTimer(1_000, dismiss)
		timer.start()
		vi.advanceTimersByTime(999)
		expect(dismiss).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(dismiss).toHaveBeenCalledOnce()
	})

	it('holds time for hover and focus independently', () => {
		vi.useFakeTimers()
		const dismiss = vi.fn()
		const timer = new TemporaryNoteTimer(1_000, dismiss)
		timer.start()
		vi.advanceTimersByTime(400)
		timer.hold('hover')
		timer.hold('focus')
		vi.advanceTimersByTime(5_000)
		timer.release('hover')
		vi.advanceTimersByTime(5_000)
		expect(dismiss).not.toHaveBeenCalled()
		timer.release('focus')
		vi.advanceTimersByTime(599)
		expect(dismiss).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(dismiss).toHaveBeenCalledOnce()
	})

	it('cancels its pending timer when disposed', () => {
		vi.useFakeTimers()
		const dismiss = vi.fn()
		const timer = new TemporaryNoteTimer(1_000, dismiss)
		timer.start()
		timer.dispose()
		vi.advanceTimersByTime(2_000)
		expect(dismiss).not.toHaveBeenCalled()
	})
})
