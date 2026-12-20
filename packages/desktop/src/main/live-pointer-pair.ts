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

export function normalizedPixel(pixel: number, edge: number): number | undefined {
	if (
		!Number.isSafeInteger(edge) ||
		edge < 1 ||
		edge > 2720 ||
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
	if (!fields(move.command.x, 'absolute') || !fields(move.command.y, 'absolute')) return
	const px = move.command.x.absolute
	const py = move.command.y.absolute
	if (typeof px !== 'number' || typeof py !== 'number') return
	const x = normalizedPixel(px, size.width)
	const y = normalizedPixel(py, size.height)
	if (x === undefined || y === undefined) return
	const pixel = { x: px, y: py, width: size.width, height: size.height }
	return { at: { x, y, pixel }, capturedAt, captureNtp }
}

/** Where one absolute move put the pointer, in the exact recorded picture. A later wheel input
 * goes there. Nothing is pressed. */
export function liveMovePoint(
	move: unknown,
	size: LivePictureSize | undefined,
	floor: number,
): { at: DisplayPoint; capturedAt: number; captureNtp: number } | undefined {
	const update = ready(move)
	if (
		!update ||
		!fields(size, 'width', 'height') ||
		!Number.isSafeInteger(floor) ||
		floor < 0 ||
		!fields(update.command, 'type', 'x', 'y') ||
		update.command.type !== 'computer.move'
	)
		return
	const captureNtp = update.input_video_capture_ntp_ms
	if (typeof captureNtp !== 'number') return
	const capturedAt = recentScreenCapture(captureNtp, floor)
	if (capturedAt === undefined) return
	if (!fields(update.command.x, 'absolute') || !fields(update.command.y, 'absolute')) return
	const px = update.command.x.absolute
	const py = update.command.y.absolute
	if (typeof px !== 'number' || typeof py !== 'number') return
	const x = normalizedPixel(px, size.width)
	const y = normalizedPixel(py, size.height)
	if (x === undefined || y === undefined) return
	return {
		at: { x, y, pixel: { x: px, y: py, width: size.width, height: size.height } },
		capturedAt,
		captureNtp,
	}
}
