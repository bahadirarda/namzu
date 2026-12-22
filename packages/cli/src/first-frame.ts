/**
 * The moment the terminal app's first frame is on screen, for work the start needs but the first
 * frame does not: it waits for this, so it never competes with drawing the message box.
 */

let drawn: () => void = () => {}

export const firstFrameDrawn: Promise<void> = new Promise((resolve) => {
	drawn = resolve
})

/** Called by the screen on its first commit. The waiters run after the renderer has painted it. */
export function noteFirstFrame(): void {
	setImmediate(drawn)
}
