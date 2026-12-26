import { ipcRenderer } from 'electron'

/**
 * The script of a page in the Browser pane, in its isolated world: the page sees nothing of it. It
 * does one thing, that a browser does for its pages: the mouse's back and forward side buttons move
 * the page. The engine hands them to the page as ordinary buttons (3 and 4) and moves nothing.
 */

const SIDE_BUTTONS: Readonly<Record<number, 'back' | 'forward'>> = { 3: 'back', 4: 'forward' }

const keep = (event: MouseEvent): void => {
	if (!SIDE_BUTTONS[event.button]) return
	event.preventDefault()
	event.stopPropagation()
}

window.addEventListener('mousedown', keep, true)
window.addEventListener('auxclick', keep, true)
window.addEventListener(
	'mouseup',
	(event) => {
		const direction = SIDE_BUTTONS[event.button]
		// Only the person's own button: an event a page's script made moves nothing.
		if (!direction || !event.isTrusted) return
		event.preventDefault()
		ipcRenderer.send('namzu:page-mouse-navigation', direction)
	},
	true,
)
