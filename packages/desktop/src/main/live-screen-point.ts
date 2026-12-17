/** A control center relative to the entire selected display, never a device pixel. */
export interface DisplayPoint {
	readonly x: number
	readonly y: number
}

/** Main-process only. A point can narrow a named selection, never authorize a click. */
export interface LiveScreenPoint extends DisplayPoint {
	readonly screenId: string
	readonly expiresAt: number
	readonly current: () => boolean
}

// Maximum age of a picture for this shortcut, including inference and review.
export const selectionLifetimeMs = 5000
const ntpEpochMs = 2_208_988_800_000

/** Both fields describe the same WebRTC picture. They are NTP milliseconds,
 * not seconds, Unix milliseconds, or a local performance.now() value. */
export function selectionCapture(begin: unknown, ready: unknown, floor: number) {
	if (typeof begin !== 'number' || !Number.isSafeInteger(begin) || begin !== ready) return
	const captured = begin - ntpEpochMs
	const now = Date.now()
	if (captured <= floor || captured > now || now - captured >= selectionLifetimeMs) return
	return captured
}

export function selectionCurrent(point: LiveScreenPoint) {
	const now = Date.now()
	return (
		Number.isFinite(point.x) &&
		Number.isFinite(point.y) &&
		Math.abs(point.x) <= 131072 &&
		Math.abs(point.y) <= 131072 &&
		Number.isSafeInteger(point.expiresAt) &&
		point.expiresAt > now &&
		point.expiresAt <= now + selectionLifetimeMs &&
		point.screenId.length > 0 &&
		point.screenId.length <= 256 &&
		point.current()
	)
}
