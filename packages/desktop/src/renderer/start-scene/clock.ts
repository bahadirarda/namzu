/** A clock that moves only while it runs; between two pictures it waits on a timer. */
export function createClock(fps: number, paint: (t: number) => void, from = 0) {
	const interval = 1000 / Math.min(30, fps)
	let time = from
	let last = 0
	let timer: ReturnType<typeof setTimeout> | undefined
	let frame: number | undefined

	function stop() {
		clearTimeout(timer)
		if (frame !== undefined) cancelAnimationFrame(frame)
		timer = frame = undefined
	}
	// A timer to the next picture, then its frame.
	function wait() {
		timer = setTimeout(() => {
			timer = undefined
			frame = requestAnimationFrame(tick)
		}, interval - 4)
	}
	function tick() {
		const now = performance.now()
		if (now - last < interval - 0.5) {
			frame = requestAnimationFrame(tick)
			return
		}
		time += Math.min(now - last, 100) / 1000
		last = now
		frame = undefined
		paint(time)
		wait()
	}

	return {
		start() {
			stop()
			last = performance.now()
			wait()
		},
		stop,
		running: () => timer !== undefined || frame !== undefined,
		/** The moment the scene has reached, in seconds. */
		time: () => time,
	}
}
