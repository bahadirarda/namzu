/** What a window's frames are asked of; a test hands in its own. */
export interface DrawingPage {
	hidden: () => boolean
	request: (run: () => void) => number
	cancel: (id: number) => void
}

const page: DrawingPage = {
	hidden: () => document.hidden,
	request: (run) => requestAnimationFrame(run),
	cancel: (id) => cancelAnimationFrame(id),
}

/**
 * Runs `run` once what the page holds now is drawn: the first frame is asked for before it is
 * painted, the second after. A hidden window draws none, so there it runs at once. Gives back what
 * calls it off.
 */
export function onceDrawn(run: () => void, on: DrawingPage = page): () => void {
	if (on.hidden()) {
		run()
		return () => {}
	}
	let frame = on.request(() => {
		frame = on.request(run)
	})
	return () => on.cancel(frame)
}
