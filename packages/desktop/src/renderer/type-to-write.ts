import { type RefObject, useEffect } from 'react'

/**
 * Typing with nothing selected writes in the message box. The key is not handled here: the box
 * takes the focus while the key is still on its way down, so the character, and an input method's
 * composition, arrive in the box as if it had been clicked first.
 */

/** Anything that reads keys of its own: a key aimed at one of these stays with it. */
const OWNS_KEYS =
	'input, textarea, select, button, summary, a[href], audio, video, iframe, webview, ' +
	'[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="button"], ' +
	'[role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], ' +
	'[role="menuitem"], [role="menu"], [role="listbox"], [role="grid"], [role="tree"], ' +
	'[role="tablist"], [role="slider"], [role="dialog"], [role="application"]'

/** A dialog or a menu that is open takes the keys, wherever the focus was left. */
const OPEN_OVER =
	'[role="dialog"]:not(.toast-root, [data-closed]), [role="alertdialog"]:not([data-closed]), ' +
	'[role="menu"]:not([data-closed]), [role="listbox"][data-open], [data-open] [role="listbox"]'

/** Whether `place` is in a dialog or a menu that is open. */
export const insideOpenOver = (place: Pick<Element, 'closest'>): boolean =>
	place.closest(OPEN_OVER) !== null

/** Whether a dialog or a menu stands open over the page, so the person is in it. */
export function somethingOpenOver(doc: Pick<Document, 'querySelectorAll'> = document): boolean {
	return [...doc.querySelectorAll(OPEN_OVER)].some((element) => element.getClientRects().length > 0)
}

/** Whether a key press is a character being written, and not a shortcut. */
export function writesACharacter(
	event: Pick<
		KeyboardEvent,
		'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'keyCode' | 'getModifierState'
	>,
): boolean {
	// An input method's first key, and a dead key waiting for its letter.
	if (event.keyCode === 229 || event.key === 'Dead') return !event.ctrlKey && !event.metaKey
	if ([...event.key].length !== 1) return false
	// AltGr writes characters on many keyboards and reads as Ctrl and Alt together.
	if (event.getModifierState?.('AltGraph')) return !event.metaKey
	return !event.ctrlKey && !event.metaKey && !event.altKey
}

function typingElsewhere(scope: HTMLElement, key: string): boolean {
	const active = document.activeElement
	if (active && active !== document.body && active !== document.documentElement) {
		if (!scope.contains(active) || active.closest(OWNS_KEYS)) return true
		// Space scrolls what is in focus, and what was reached with Tab (a long output) reads its keys.
		if (
			key === ' ' ||
			(active as HTMLElement).matches('[tabindex]:not([tabindex="-1"]):focus-visible')
		)
			return true
	}
	return somethingOpenOver()
}

export function useTypeToWrite({
	enabled,
	pane,
	box,
}: {
	/** The switch is on and this pane is the one the person is in. */
	enabled: boolean
	pane: RefObject<HTMLElement | null>
	box: RefObject<HTMLTextAreaElement | null>
}): void {
	useEffect(() => {
		if (!enabled) return
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || !writesACharacter(event)) return
			const field = box.current
			const scope = pane.current
			if (!field || !scope || field.disabled || field.readOnly) return
			// Not on screen: another view stands where the conversation was.
			if (field.getClientRects().length === 0 || typingElsewhere(scope, event.key)) return
			field.focus()
			field.setSelectionRange(field.value.length, field.value.length)
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [enabled, pane, box])
}
