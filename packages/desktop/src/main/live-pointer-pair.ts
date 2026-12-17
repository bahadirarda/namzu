import { type DisplayPoint, recentScreenCapture } from './live-screen-point.js'

export type LivePictureSize = { readonly width: number; readonly height: number }

/** Match only plain wire records. Never read inherited fields or call accessors. */
function fields(value: unknown, ...keys: string[]): value is Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const proto = Object.getPrototypeOf(value)
	if (proto !== Object.prototype && proto !== null) return false
	return (
		Reflect.ownKeys(value).length === keys.length &&
		keys.every((key) => {
			const field = Object.getOwnPropertyDescriptor(value, key)
			return field?.enumerable && Object.hasOwn(field, 'value')
		})
	)
}

function ready(value: unknown) {
	if (
		!fields(value, 'op', 'command_id', 'input_video_capture_ntp_ms', 'command') ||
		value.op !== 'ready' ||
		typeof value.command_id !== 'string' ||
		!/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(value.command_id)
	)
		return
	return value
}

function axis(value: unknown, edge: number): number | undefined {
	if (!Number.isSafeInteger(edge) || edge < 1 || edge > 2720 || !fields(value, 'absolute')) return
	const pixel = value.absolute
	if (
		typeof pixel !== 'number' ||
		!Number.isSafeInteger(pixel) ||
		Object.is(pixel, -0) ||
		pixel < 0 ||
		pixel >= edge
	)
		return
	// Rounding the last in-bounds pixel of a wide display can produce 1000.
	return Math.min(999, Math.round((pixel * 1000) / edge))
}

/** Extract one location hint from the exact recorded picture. Neither command
 * is executable. The host still owns id replay checks and named selection. */
export function livePointerPair(
	updates: readonly unknown[],
	size: LivePictureSize | undefined,
	floor: number,
): { at: DisplayPoint; capturedAt: number; captureNtp: number } | undefined {
	if (
		!Array.isArray(updates) ||
		updates.length !== 2 ||
		Reflect.ownKeys(updates).length !== 3 ||
		!fields(size, 'width', 'height') ||
		!Number.isSafeInteger(floor) ||
		floor < 0
	)
		return
	const move = ready(Object.getOwnPropertyDescriptor(updates, '0')?.value)
	const click = ready(Object.getOwnPropertyDescriptor(updates, '1')?.value)
	if (
		!move ||
		!click ||
		move.command_id === click.command_id ||
		!fields(move.command, 'type', 'x', 'y') ||
		move.command.type !== 'computer.move' ||
		!fields(click.command, 'type', 'button') ||
		click.command.type !== 'computer.click' ||
		click.command.button !== 'left'
	)
		return
	const captureNtp = move.input_video_capture_ntp_ms
	if (typeof captureNtp !== 'number' || captureNtp !== click.input_video_capture_ntp_ms) return
	const capturedAt = recentScreenCapture(captureNtp, floor)
	if (capturedAt === undefined) return
	const x = axis(move.command.x, size.width)
	const y = axis(move.command.y, size.height)
	if (x === undefined || y === undefined) return
	return { at: { x, y }, capturedAt, captureNtp }
}
