import { describe, expect, it, vi } from 'vitest'
import { focusArrivedBox } from './use-home.js'

/** A page with these matches of what counts as open over it; a match with no rectangle is not drawn. */
function page(...drawn: boolean[]) {
	const asked: string[] = []
	return {
		asked,
		doc: {
			querySelectorAll: (selector: string) => {
				asked.push(selector)
				return drawn.map((shown) => ({ getClientRects: () => ({ length: shown ? 1 : 0 }) }))
			},
		} as unknown as Document,
	}
}

describe('the cursor when the app arrives somewhere by itself', () => {
	it('goes to the box when nothing is open over the page', () => {
		const focus = vi.fn()
		expect(focusArrivedBox({ focus }, page().doc)).toBe(true)
		expect(focus).toHaveBeenCalledTimes(1)
	})

	it('stays in a dialog or a menu the person has open', () => {
		const focus = vi.fn()
		const over = page(true)
		expect(focusArrivedBox({ focus }, over.doc)).toBe(false)
		expect(focus).not.toHaveBeenCalled()
		const [selector] = over.asked
		expect(selector).toContain('[role="dialog"]:not(.toast-root, [data-closed])')
		expect(selector).toContain('[role="alertdialog"]:not([data-closed])')
		expect(selector).toContain('[role="menu"]:not([data-closed])')
	})

	it('is not held back by one that is on the page but not drawn', () => {
		const focus = vi.fn()
		expect(focusArrivedBox({ focus }, page(false).doc)).toBe(true)
		expect(focus).toHaveBeenCalledTimes(1)
	})
})
