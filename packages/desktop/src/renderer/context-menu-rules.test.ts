import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	anotherMenuOpen,
	endsTheOpeningPress,
	keepsHeldMenu,
	keyboardTaken,
	opensContextMenuByKey,
	ownRightClicksOnly,
	ownTouchesOnly,
	unlessAnotherMenu,
} from './context-menu-rules.js'

const release = (clientX: number, clientY: number, reason = 'cancel-open') => ({
	reason,
	event: { clientX, clientY } as unknown as Event,
	cancel: vi.fn(),
})

describe('a held press on a context menu', () => {
	const press = { clientX: 100, clientY: 200 }

	it('keeps the menu when the button comes up where it went down', () => {
		for (const details of [release(100, 200), release(103, 204)]) {
			expect(keepsHeldMenu(press, false, details)).toBe(true)
			expect(details.cancel).toHaveBeenCalledOnce()
		}
	})

	it('lets the menu close when the pointer has left the spot', () => {
		const details = release(140, 200)
		expect(keepsHeldMenu(press, false, details)).toBe(false)
		expect(details.cancel).not.toHaveBeenCalled()
	})

	it('leaves every other way of closing alone', () => {
		for (const reason of ['escape-key', 'outside-press', 'item-press']) {
			const details = release(100, 200, reason)
			expect(keepsHeldMenu(press, false, details)).toBe(false)
			expect(details.cancel).not.toHaveBeenCalled()
		}
		expect(keepsHeldMenu(press, true, release(100, 200))).toBe(false)
		expect(keepsHeldMenu(undefined, false, release(100, 200))).toBe(false)
	})
})

describe('the keys that open a row menu', () => {
	it('takes the context-menu key and Shift+F10, not F10 alone', () => {
		expect(opensContextMenuByKey({ key: 'ContextMenu', shiftKey: false })).toBe(true)
		expect(opensContextMenuByKey({ key: 'F10', shiftKey: true })).toBe(true)
		expect(opensContextMenuByKey({ key: 'F10', shiftKey: false })).toBe(false)
	})
})

describe('a right-click in something drawn elsewhere', () => {
	const press = (inside: boolean) => ({
		currentTarget: { contains: () => inside } as unknown as Element,
		target: {} as EventTarget,
		preventDefault: vi.fn(),
		stopPropagation: vi.fn(),
		preventBaseUIHandler: vi.fn(),
	})
	type Press = Parameters<typeof ownRightClicksOnly>[0]

	it('opens nothing on the element it was drawn from', () => {
		const event = press(false)
		ownRightClicksOnly(event as unknown as Press)
		expect(event.preventBaseUIHandler).toHaveBeenCalledOnce()
		expect(event.preventDefault).toHaveBeenCalledOnce()
		expect(event.stopPropagation).toHaveBeenCalledOnce()
	})

	it('starts no long press there, and lets the touch itself be', () => {
		const event = press(false)
		ownTouchesOnly(event as unknown as Press)
		expect(event.preventBaseUIHandler).toHaveBeenCalledOnce()
		expect(event.preventDefault).not.toHaveBeenCalled()
		expect(event.stopPropagation).not.toHaveBeenCalled()
	})

	it('opens nothing on a button whose menu is already up', () => {
		const closest = vi.fn(() => ({}))
		const event = { ...press(true), target: { closest } as unknown as EventTarget }
		ownRightClicksOnly(event as unknown as Press)
		expect(closest).toHaveBeenCalledWith('button[aria-haspopup="menu"][aria-expanded="true"]')
		expect(event.preventBaseUIHandler).toHaveBeenCalledOnce()
		expect(event.preventDefault).toHaveBeenCalledOnce()
	})

	it('leaves one on the element itself alone', () => {
		const event = press(true)
		ownRightClicksOnly(event as unknown as Press)
		expect(event.preventBaseUIHandler).not.toHaveBeenCalled()
		expect(event.preventDefault).not.toHaveBeenCalled()
	})
})

describe('the release of the press that opened a menu', () => {
	const up = (button: number, timeStamp: number) => ({ button, timeStamp })

	it('picks nothing while the press is a quick one', () => {
		expect(endsTheOpeningPress(1000, up(2, 1060))).toBe(true)
		expect(endsTheOpeningPress(1000, up(2, 1499))).toBe(true)
	})

	it('picks the item once the button has been held', () => {
		expect(endsTheOpeningPress(1000, up(2, 1500))).toBe(false)
	})

	it('leaves the other button, and a menu that no press opened, alone', () => {
		expect(endsTheOpeningPress(1000, up(0, 1060))).toBe(false)
		expect(endsTheOpeningPress(undefined, up(2, 1060))).toBe(false)
	})
})

describe('who has the keyboard when a menu closes', () => {
	afterEach(() => vi.unstubAllGlobals())
	const page = ({ menu = false, dialog = false }) =>
		vi.stubGlobal('document', {
			querySelector: () => (menu ? {} : null),
			activeElement: { closest: () => (dialog ? {} : null) },
		})

	it('is another menu, or for a row menu a dialog too', () => {
		page({})
		expect([anotherMenuOpen(), keyboardTaken()]).toEqual([false, false])
		page({ menu: true })
		expect([anotherMenuOpen(), keyboardTaken()]).toEqual([true, true])
		page({ dialog: true })
		expect([anotherMenuOpen(), keyboardTaken()]).toEqual([false, true])
	})

	it('keeps a closing menu from taking it back to its box', () => {
		const box = {} as HTMLElement
		page({})
		expect(unlessAnotherMenu({ current: box })()).toBe(box)
		expect(unlessAnotherMenu({ current: null })()).toBe(true)
		page({ menu: true })
		expect(unlessAnotherMenu({ current: box })()).toBe(false)
	})
})
