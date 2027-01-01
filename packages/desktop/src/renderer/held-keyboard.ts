/**
 * Whether the person took the keyboard somewhere after the press that owes a message box the cursor:
 * into a menu or a dialog they opened, or along the page with the keys. What they have it on then
 * keeps it, also once that menu has closed and handed it back. A button pressed with the mouse alone
 * takes it nowhere, and neither does a dialog the app opens by itself.
 */
import { useEffect } from 'react'
import { insideOpenOver } from './type-to-write.js'

/** A message box, in whichever pane. */
const BOX = 'textarea[data-draft-owner]'
const CONTROL = 'button, a[href], summary, [role], [tabindex]'
/** The keys that go along the page, or open or press what has them. */
const GOES = /^(?:Tab|Arrow\w+|Home|End|PageUp|PageDown|ContextMenu|F6|F10|Enter| )$/

type Place = Pick<Element, 'closest' | 'matches'>
type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey'>

export class HeldKeyboard {
	/** What had the keyboard at the press. */
	pressed: unknown
	private by: 'mouse' | 'keys' | undefined
	private held = false
	private goesOn = false

	/** A press leads a pane somewhere: its box is owed the cursor from here on. */
	press(on: unknown): void {
		if (this.goesOn) return
		this.pressed = on
		this.release()
	}

	/** Runs the next step of a press from before: what the person did since it still counts. */
	goOn<T>(step: () => T): T {
		const before = this.goesOn
		this.goesOn = true
		try {
			return step()
		} finally {
			this.goesOn = before
		}
	}

	/** The box has the keyboard, or gets it for what was typed. */
	release(): void {
		this.by = undefined
		this.held = false
	}

	pointer(at: Place, button = 0): void {
		if (insideOpenOver(at)) return
		this.release()
		if (button === 2 || (!at.matches(BOX) && at.closest(CONTROL))) this.by = 'mouse'
	}

	key({ key, ctrlKey, metaKey }: Key, at: Place): void {
		// A shortcut is for the app, wherever the keyboard is.
		if (ctrlKey || metaKey || insideOpenOver(at)) return
		if (GOES.test(key) && (key === 'Tab' || !at.matches(BOX))) this.by = 'keys'
	}

	focus(at: Place): void {
		if (at.matches(BOX)) this.release()
		else if (this.by === 'keys' || (this.by && insideOpenOver(at))) this.held = true
	}

	/** Whether `at`, which has the keyboard now, is where the person took it. */
	holds(at: Element | null | undefined): boolean {
		return this.held && Boolean(at) && at !== at?.ownerDocument.body
	}
}

/** The window has one keyboard, whichever pane it is in. */
export const heldKeyboard = new HeldKeyboard()

export function useHeldKeyboard(): void {
	useEffect(() => {
		const on = <K extends 'pointerdown' | 'keydown' | 'focusin'>(
			type: K,
			tell: (at: Element, event: WindowEventMap[K]) => void,
		) => {
			const heard = (event: WindowEventMap[K]) => {
				if (event.target instanceof Element) tell(event.target, event)
			}
			window.addEventListener(type, heard, true)
			return () => window.removeEventListener(type, heard, true)
		}
		const ends = [
			on('pointerdown', (at, event) => heldKeyboard.pointer(at, event.button)),
			on('keydown', (at, event) => heldKeyboard.key(event, at)),
			on('focusin', (at) => heldKeyboard.focus(at)),
		]
		return () => {
			for (const end of ends) end()
		}
	}, [])
}
