/** A click on an empty part of the box puts the cursor in it, as a click on the words does. */
import { type RefObject, useEffect } from 'react'

/** What has a click of its own. */
const OWN =
	'button, a, input, textarea, label, summary, [role="button"], .attachment-list, .attachment-tray'

export function useBoxFocus(
	hostRef: RefObject<HTMLElement | null>,
	inputRef: RefObject<HTMLTextAreaElement | null>,
): void {
	useEffect(() => {
		const host = hostRef.current
		// The Pal's box is another shape and keeps its own behaviour.
		if (!host?.closest('.normal-composer-shell')) return
		// The page's own listener: a menu drawn elsewhere in the window is not inside the box, though
		// it is opened from it.
		const focus = (event: MouseEvent) => {
			if (!(event.target instanceof Element) || event.target.closest(OWN)) return
			if (window.getSelection()?.toString()) return
			inputRef.current?.focus()
		}
		host.addEventListener('click', focus)
		return () => host.removeEventListener('click', focus)
	}, [hostRef, inputRef])
}
