import { ipcRenderer } from 'electron'

/**
 * The script of the clear view that lies over a page while the person picks an element of it (see
 * main/page-pick.ts). It tells where the pointer is and draws the box it is told to.
 */

let moved: { x: number; y: number } | undefined

window.addEventListener('mousemove', (event) => {
	const waiting = moved !== undefined
	moved = { x: event.clientX, y: event.clientY }
	if (waiting) return
	requestAnimationFrame(() => {
		if (moved) ipcRenderer.send('page-pick-point', moved.x, moved.y)
		moved = undefined
	})
})
document.addEventListener('mouseleave', () => {
	moved = undefined
	ipcRenderer.send('page-pick-leave')
})
window.addEventListener('click', (event) => {
	if (event.isTrusted)
		ipcRenderer.send('page-pick-choose', event.clientX, event.clientY, event.shiftKey)
})
window.addEventListener(
	'wheel',
	(event) => {
		event.preventDefault()
		// Lines are turned into points; a page's line is about this high.
		const unit = event.deltaMode === 1 ? 16 : 1
		ipcRenderer.send(
			'page-pick-scroll',
			event.clientX,
			event.clientY,
			event.deltaX * unit,
			event.deltaY * unit,
		)
	},
	{ passive: false },
)

ipcRenderer.on(
	'page-pick-box',
	(
		_event,
		found: { x: number; y: number; width: number; height: number; label: string } | undefined,
	) => {
		const box = document.getElementById('box')
		const label = document.getElementById('label')
		if (!box || !label) return
		box.style.display = found ? 'block' : 'none'
		label.style.display = found ? 'block' : 'none'
		if (!found) return
		box.style.left = `${found.x}px`
		box.style.top = `${found.y}px`
		box.style.width = `${found.width}px`
		box.style.height = `${found.height}px`
		label.textContent = found.label
		// Above the box where there is room, else inside its top edge.
		const top = found.y >= 20 ? found.y - 20 : Math.max(0, found.y) + 2
		label.style.top = `${Math.min(top, innerHeight - 20)}px`
		label.style.left = `${Math.max(0, Math.min(found.x, innerWidth - label.offsetWidth))}px`
	},
)
