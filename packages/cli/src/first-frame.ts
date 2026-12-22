/**
 * The moment the terminal app's first frame is on screen, for work the start needs but the first
 * frame does not: it waits for this, so it never competes with drawing the message box.
 *
 * One wait for each launch: a process that opens the app again waits for the new screen.
 */

let drawn: () => void = () => {}
let frame: Promise<void>

/** Start waiting for a new screen's first frame. Called before a launch hands out the wait. */
export function expectFirstFrame(): void {
	frame = new Promise((resolve) => {
		drawn = resolve
	})
}

expectFirstFrame()

export function firstFrameDrawn(): Promise<void> {
	return frame
}

/** Called by the screen on its first commit. The waiters run after the renderer has painted it. */
export function noteFirstFrame(): void {
	setImmediate(drawn)
}
