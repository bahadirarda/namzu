import type { Display } from 'electron'

/**
 * The absolute y of a screen task overlay, in Electron display coordinates.
 * Electron does not expose NSScreen.safeAreaInsets. For Macs with a camera strip
 * the panel is a little taller than 16:10, and the reserved area above the
 * workspace accounts for that extra height. Allow for scaled display modes.
 * Leave normal menu bars, hidden menus and external screens alone.
 */
export function screenTaskTop(
	display: Pick<Display, 'bounds' | 'workArea' | 'internal'>,
	notch: boolean,
	normalInset: number,
): number {
	const { bounds, workArea } = display
	const normal = workArea.y + normalInset
	if (!notch || !display.internal) return normal
	const top = workArea.y - bounds.y
	const extra = bounds.height - (bounds.width * 10) / 16
	return top >= 28 && top <= 56 && Math.abs(extra - top) <= 8 ? workArea.y : normal
}
