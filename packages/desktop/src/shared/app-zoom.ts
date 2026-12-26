/**
 * How large Namzu's own windows are drawn, in percent. Settings offers these steps; the View menu's
 * keys move half a zoom level at a time, as the window system does, and whatever they land on is
 * kept and shown beside the steps.
 */
export const APP_ZOOM_MIN = 25
export const APP_ZOOM_MAX = 500
export const APP_ZOOM_STEPS: readonly number[] = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200]

/** The steps to choose from, with the current value among them when it is not one of them. */
export function appZoomChoices(current: number): readonly number[] {
	return APP_ZOOM_STEPS.includes(current)
		? APP_ZOOM_STEPS
		: [...APP_ZOOM_STEPS, current].sort((a, b) => a - b)
}

/** One press of Zoom In or Zoom Out: half a level, where a level is a fifth larger or smaller. */
export function zoomedByKey(percent: number, direction: 'in' | 'out'): number {
	const level = Math.log(percent / 100) / Math.log(1.2) + (direction === 'in' ? 0.5 : -0.5)
	return Math.min(APP_ZOOM_MAX, Math.max(APP_ZOOM_MIN, Math.round(1.2 ** level * 100)))
}

/**
 * A rectangle the page measured, as the window counts it. A zoomed page counts larger or smaller
 * pixels than its window, so a native view placed over it has to be scaled with it.
 */
export function inWindowPoints<Box extends { x: number; y: number; width: number; height: number }>(
	box: Box,
	zoomFactor: number,
): Box {
	if (!Number.isFinite(zoomFactor) || zoomFactor === 1) return box
	return {
		...box,
		x: box.x * zoomFactor,
		y: box.y * zoomFactor,
		width: box.width * zoomFactor,
		height: box.height * zoomFactor,
	}
}
