import {
	recentScreenCapture,
	screenCaptureTime,
	selectionLifetimeMs,
} from '../shared/screen-capture-time.js'

export { recentScreenCapture, screenCaptureTime, selectionLifetimeMs }

/** A control center relative to the entire selected display, never a device pixel. */
export interface DisplayPoint {
	readonly x: number
	readonly y: number
	/** Only a validated move/click pair retains its measured raster coordinates.
	 * The normalized text protocol cannot supply these. */
	readonly pixel?: {
		readonly x: number
		readonly y: number
		readonly width: number
		readonly height: number
	}
}

/** Main-process only. A point can narrow a named selection, never authorize a click. */
export interface LiveScreenPoint extends DisplayPoint {
	/** Keep the receipt reference in the panel. It never enters the task prompt or tool input. */
	readonly clickId?: string
	/** Approved after the picture expired: something at the point must carry the approved name. */
	readonly named?: true
	/** Local only. The utterance's text is data, never the task prompt. */
	readonly draft?: { readonly app: string; readonly text: string; readonly stamp?: string }
	readonly following?: readonly DisplayPoint[]
	readonly screenId: string
	readonly expiresAt: number
	readonly current: () => boolean
}

/** Both fields describe the same WebRTC picture. They are NTP milliseconds,
 * not seconds, Unix milliseconds, or a local performance.now() value. */
export function selectionCapture(begin: unknown, ready: unknown, floor: number) {
	if (begin === ready) return recentScreenCapture(begin, floor)
}

export function selectionCurrent(point: LiveScreenPoint) {
	const now = Date.now()
	return (
		(point.following === undefined ||
			(point.following.length >= 1 && point.following.length <= 5)) &&
		[point, ...(point.following ?? [])].every(
			({ x, y }) =>
				Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 131072 && Math.abs(y) <= 131072,
		) &&
		Number.isSafeInteger(point.expiresAt) &&
		point.expiresAt > now &&
		point.expiresAt <= now + selectionLifetimeMs &&
		point.screenId.length > 0 &&
		point.screenId.length <= 256 &&
		point.current()
	)
}
