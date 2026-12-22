import { sentScreenCapture } from '../shared/screen-capture-time.js'
import { type DisplayPoint, recentScreenCapture } from './live-screen-point.js'
import { moveMilliseconds } from './screen-native-commands.js'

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

function ready(value: unknown, untimed = false) {
	if (
		!(
			fields(value, 'op', 'command_id', 'input_video_capture_ntp_ms', 'command') ||
			(untimed && fields(value, 'op', 'command_id', 'command'))
		) ||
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

/** A record without the fields that are null, which the live session leaves out. */
function present(value: unknown): Record<string, unknown> | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return
	return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null))
}

/** A move's own fields: where it goes and, for a timed one, how long it takes. Others are ignored, as
 * the live session ignores them. */
function moveCommand(update: Record<string, unknown>) {
	const command = present(update.command)
	if (!command || command.type !== 'computer.move') return
	const ms = moveMilliseconds(command)
	if (ms === undefined) return
	return { x: present(command.x), y: present(command.y), ms }
}

/** One axis of a move: an absolute pixel, or with `from` an offset from it. */
function axisPixel(axis: unknown, from: number | undefined): number | undefined {
	if (fields(axis, 'absolute')) return typeof axis.absolute === 'number' ? axis.absolute : undefined
	if (from === undefined || !fields(axis, 'relative')) return
	const offset = axis.relative
	if (typeof offset !== 'number' || !Number.isSafeInteger(offset)) return
	return from + offset
}

function placeMove(
	move: unknown,
	size: LivePictureSize | undefined,
	floor: number,
	from?: DisplayPoint,
	/** Also places a move that says no picture time, on the picture there is now. */
	untimed = false,
): { at: DisplayPoint; capturedAt: number; captureNtp?: number; ms: number } | undefined {
	const update = ready(move, untimed)
	if (!update || !fields(size, 'width', 'height') || !Number.isSafeInteger(floor) || floor < 0)
		return
	const command = moveCommand(update)
	if (!command) return
	const captureNtp = update.input_video_capture_ntp_ms
	if (captureNtp === undefined ? !untimed : typeof captureNtp !== 'number') return
	// Whether one without a time is of what was ended is decided by its caller.
	const capturedAt = captureNtp === undefined ? Date.now() : sentScreenCapture(captureNtp, floor)
	if (capturedAt === undefined) return
	// An offset counts only from a point measured on a picture of the same size.
	const base =
		from?.pixel && from.pixel.width === size.width && from.pixel.height === size.height
			? from.pixel
			: undefined
	const px = axisPixel(command.x, base?.x)
	const py = axisPixel(command.y, base?.y)
	if (px === undefined || py === undefined) return
	const x = normalizedPixel(px, size.width)
	const y = normalizedPixel(py, size.height)
	if (x === undefined || y === undefined) return
	return {
		at: { x, y, pixel: { x: px, y: py, width: size.width, height: size.height } },
		capturedAt,
		...(typeof captureNtp === 'number' ? { captureNtp } : {}),
		ms: command.ms,
	}
}

/** Where one absolute move put the pointer, in the exact recorded picture. A later wheel input
 * goes there. Nothing is pressed. A timed move goes to the same place: the session's own pointer
 * does not travel. */
export function liveMovePoint(
	move: unknown,
	size: LivePictureSize | undefined,
	floor: number,
): { at: DisplayPoint; capturedAt: number; captureNtp: number } | undefined {
	const placed = placeMove(move, size, floor)
	if (placed?.captureNtp === undefined) return
	return { at: placed.at, capturedAt: placed.capturedAt, captureNtp: placed.captureNtp }
}

/** Where one move of a drag puts the pointer, in the exact recorded picture, and how long its leg
 * takes. As in the live session, a move while a button is held may also be an offset from the point before
 * it, `from`, when that was measured on a picture of the same size; it must stay inside the picture.
 * The picture time of a command is optional: without one the move is placed on the picture there is
 * now. Nothing is pressed here. */
export function liveDragPoint(
	move: unknown,
	size: LivePictureSize | undefined,
	floor: number,
	from: DisplayPoint | undefined,
): { at: DisplayPoint; capturedAt: number; captureNtp?: number; ms: number } | undefined {
	return placeMove(move, size, floor, from, true)
}
