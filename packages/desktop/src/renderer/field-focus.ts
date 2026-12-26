/**
 * A field you type in and a system drop-down match `:focus-visible` after a mouse click too, so the page
 * marks the ones the keyboard brought the focus to. keyboard-focus.css tints them. Switches, checkboxes
 * and buttons need none of this: there the browser tells a click from the keyboard.
 */
const MARK = 'data-keyboard-focus'

const FIELDS =
	'select, textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="reset"], [type="file"], [type="color"], [type="hidden"])'
/** Keys that neither move the focus nor say that the keyboard is what moves it. */
const PASSIVE = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Escape'])

export function watchFieldFocus(doc: Document): () => void {
	// Whether the keyboard is what would move the focus now: Tab, a key pressed outside a field (Enter on
	// a button that opens a dialog) or a shortcut. A pointer says no; typing in a field changes nothing.
	let keyboard = false
	// The element that had the focus when the window lost it: it gets the same state back.
	let away: Element | null = null
	const field = (target: EventTarget | null): HTMLElement | undefined =>
		target instanceof HTMLElement && target.matches(FIELDS) ? target : undefined
	const key = (event: KeyboardEvent): void => {
		if (PASSIVE.has(event.key)) return
		const chord = event.metaKey || event.ctrlKey
		// With a modifier, Tab switches apps or views rather than fields.
		if (event.key === 'Tab') keyboard = !(chord || event.altKey)
		else if (chord || !field(event.target)) keyboard = true
	}
	const pointer = (event: Event): void => {
		keyboard = false
		// A click on the field the keyboard is in takes the mark off it.
		if (event.target === doc.activeElement) field(event.target)?.removeAttribute(MARK)
	}
	const focusIn = (event: FocusEvent): void => {
		const element = field(event.target)
		if (element !== away) element?.toggleAttribute(MARK, keyboard)
		away = null
	}
	const focusOut = (event: FocusEvent): void => {
		// A window that loses the focus keeps its focused element.
		if (doc.activeElement === event.target) away = doc.activeElement
		else field(event.target)?.removeAttribute(MARK)
	}
	doc.addEventListener('keydown', key, true)
	doc.addEventListener('pointerdown', pointer, true)
	doc.addEventListener('focusin', focusIn, true)
	doc.addEventListener('focusout', focusOut, true)
	return () => {
		doc.removeEventListener('keydown', key, true)
		doc.removeEventListener('pointerdown', pointer, true)
		doc.removeEventListener('focusin', focusIn, true)
		doc.removeEventListener('focusout', focusOut, true)
	}
}
