import { describe, expect, it } from 'vitest'
import { HeldKeyboard } from './held-keyboard.js'

const body = {} as Element
Object.assign(body, { ownerDocument: { body } })
/** A place on the page: a message box, a control, or something in an open menu or dialog. */
const place = (is: { box?: boolean; control?: boolean; over?: boolean } = {}) =>
	({
		matches: () => is.box === true,
		closest: (selector: string) =>
			(selector.includes('[role="menu"]') ? is.over : is.control) ? {} : null,
		ownerDocument: { body },
	}) as unknown as Element

const row = place({ control: true })
const item = place({ control: true, over: true })
const box = place({ box: true })
const key = (pressed: string, held: { ctrlKey?: boolean; metaKey?: boolean } = {}) => ({
	key: pressed,
	ctrlKey: false,
	metaKey: false,
	...held,
})

/** A project's name was pressed with the mouse, and its chat is on its way. */
const pressed = () => {
	const keyboard = new HeldKeyboard()
	keyboard.pointer(row)
	keyboard.focus(row)
	keyboard.press(row)
	return keyboard
}

describe('the keyboard after a press that owes a box the cursor', () => {
	it('is for the box where nothing was done since', () => {
		const keyboard = pressed()
		expect(keyboard.pressed).toBe(row)
		expect(keyboard.holds(row)).toBe(false)
	})

	it.each([0, 2])(
		'stays in a menu opened with mouse button %i, and where it closes to',
		(button) => {
			const keyboard = pressed()
			keyboard.pointer(row, button)
			keyboard.focus(item)
			expect(keyboard.holds(item)).toBe(true)
			keyboard.key(key('Escape'), item)
			keyboard.focus(row)
			expect(keyboard.holds(row)).toBe(true)
		},
	)

	it('stays on a row reached with the keys', () => {
		const keyboard = pressed()
		keyboard.key(key('ArrowDown'), row)
		keyboard.focus(row)
		expect(keyboard.holds(row)).toBe(true)
	})

	it('is not taken anywhere by a button, by text or by a shortcut', () => {
		const keyboard = pressed()
		keyboard.pointer(row)
		keyboard.focus(row)
		expect(keyboard.holds(row)).toBe(false)
		keyboard.pointer(place())
		expect(keyboard.holds(row)).toBe(false)
		keyboard.key(key('ArrowDown', { metaKey: true }), row)
		keyboard.focus(row)
		expect(keyboard.holds(row)).toBe(false)
	})

	it('is not held by a dialog the app opened by itself', () => {
		const keyboard = pressed()
		keyboard.focus(item)
		expect(keyboard.holds(item)).toBe(false)
	})

	it('is not taken out of the box by keys that move its cursor, but is by Tab', () => {
		const keyboard = pressed()
		keyboard.focus(box)
		keyboard.key(key('ArrowUp'), box)
		keyboard.focus(row)
		expect(keyboard.holds(row)).toBe(false)
		keyboard.key(key('Tab'), box)
		keyboard.focus(row)
		expect(keyboard.holds(row)).toBe(true)
	})

	it('is for the box again once it had it, or something else was pressed', () => {
		const keyboard = pressed()
		const reach = () => {
			keyboard.key(key('Tab'), row)
			keyboard.focus(row)
			expect(keyboard.holds(row)).toBe(true)
		}
		reach()
		keyboard.focus(box)
		expect(keyboard.holds(row)).toBe(false)
		reach()
		keyboard.press(item)
		expect(keyboard.pressed).toBe(item)
		expect(keyboard.holds(row)).toBe(false)
	})

	it('stays where it is while that press only goes on', () => {
		const keyboard = pressed()
		keyboard.key(key('Tab'), row)
		keyboard.focus(item)
		expect(
			keyboard.goOn(() => {
				keyboard.press(item)
				return keyboard.holds(item)
			}),
		).toBe(true)
		expect(keyboard.pressed).toBe(row)
		keyboard.press(item)
		expect(keyboard.holds(item)).toBe(false)
	})

	it('is nobody’s once what had it is gone from the page', () => {
		const keyboard = pressed()
		keyboard.key(key('Tab'), row)
		keyboard.focus(row)
		expect(keyboard.holds(row)).toBe(true)
		expect(keyboard.holds(body)).toBe(false)
		expect(keyboard.holds(null)).toBe(false)
	})
})
