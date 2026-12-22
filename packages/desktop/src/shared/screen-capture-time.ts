/** A placement stays valid for at most this long, including inference and review. */
export const selectionLifetimeMs = 5000
const ntpEpochMs = 2_208_988_800_000

/** When a picture was taken, in Unix milliseconds. Undefined when the session did not say. */
export function screenCaptureTime(time: unknown) {
	return typeof time === 'number' && Number.isSafeInteger(time) ? time - ntpEpochMs : undefined
}

/**
 * A capture time this session can still act on: later than the last floor (a gap, a resize, a display
 * change, an effect or the person's input) and not in the future. It has no age limit: as in the live session,
 * a picture counts for as long as the record of sent pictures holds it and nothing retired it.
 */
export function sentScreenCapture(time: unknown, floor: number) {
	const captured = screenCaptureTime(time)
	if (captured === undefined || captured <= floor || captured > Date.now()) return
	return captured
}

/** Only NTP milliseconds later than the last accepted picture on this session. */
export function recentScreenCapture(time: unknown, floor: number) {
	const captured = screenCaptureTime(time)
	const now = Date.now()
	if (
		captured === undefined ||
		captured <= floor ||
		captured > now ||
		now - captured >= selectionLifetimeMs
	)
		return
	return captured
}
