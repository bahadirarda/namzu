/** A placement stays valid for at most this long, including inference and review. */
export const selectionLifetimeMs = 5000
const ntpEpochMs = 2_208_988_800_000

/** Only NTP milliseconds later than the last accepted picture on this session. */
export function recentScreenCapture(time: unknown, floor: number) {
	if (typeof time !== 'number' || !Number.isSafeInteger(time)) return
	const captured = time - ntpEpochMs
	const now = Date.now()
	if (captured <= floor || captured > now || now - captured >= selectionLifetimeMs) return
	return captured
}
