import { afterEach, describe, expect, it, vi } from 'vitest'
import { heldKeyboard } from './held-keyboard.js'
import { focusArrivedBox, focusOwedBox } from './use-home.js'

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

/** A page with the cursor in `held`: a field, or not, and in a dialog on its way out, or not. */
function cursorIn(held: { writes: boolean; closing?: boolean }, ...drawn: boolean[]) {
	return {
		...page(...drawn).doc,
		activeElement: {
			matches: () => held.writes,
			closest: () => (held.closing ? {} : null),
		},
	} as unknown as Document
}

describe('a cursor the box is still owed', () => {
	it('stays in another field the person has moved to, and is not asked for again', () => {
		const focus = vi.fn()
		expect(focusOwedBox({ focus }, cursorIn({ writes: true }))).toBe(true)
		expect(focus).not.toHaveBeenCalled()
	})

	it.each([
		['a button', { writes: false }],
		['a field of a dialog that is closing', { writes: true, closing: true }],
	])('goes to the box from %s', (_, held) => {
		const focus = vi.fn()
		expect(focusOwedBox({ focus }, cursorIn(held))).toBe(true)
		expect(focus).toHaveBeenCalledTimes(1)
	})

	it('waits while a dialog or a menu is open', () => {
		const focus = vi.fn()
		expect(focusOwedBox({ focus }, cursorIn({ writes: true }, true))).toBe(false)
		expect(focus).not.toHaveBeenCalled()
	})
})

describe('the keyboard on a row the person reached since', () => {
	afterEach(() => heldKeyboard.press(undefined))

	const row = {
		matches: () => false,
		closest: () => null,
		ownerDocument: { body: null },
	} as unknown as Element
	const doc = { ...page().doc, activeElement: row } as unknown as Document

	it.each([
		['arrives', focusArrivedBox],
		['is still owed the cursor', focusOwedBox],
	])('is not taken by a box that %s, which asks no more', (_, gives) => {
		const focus = vi.fn()
		heldKeyboard.key({ key: 'ArrowDown', ctrlKey: false, metaKey: false }, row)
		heldKeyboard.focus(row)
		expect(gives({ focus }, doc)).toBe(true)
		expect(focus).not.toHaveBeenCalled()
		heldKeyboard.press(row)
		expect(gives({ focus }, doc)).toBe(true)
		expect(focus).toHaveBeenCalledTimes(1)
	})
})
