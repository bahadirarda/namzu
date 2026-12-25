import type { ActionInput } from '../../../tools/builtins/computer-use.js'
import type { MouseButton } from '../../../types/computer-use/index.js'

const MAX_LINE_LENGTH = 4_000
const MAX_COORDINATE = 100_000
const MAX_SCROLL_TICKS = 50
const DEFAULT_SLEEP_MS = 32

/** Capabilities of this turn's computer tool. The kernel still checks every action. */
export interface ComputerCommandOptions {
	readonly maxCoordinate?: number
	readonly mouseClickButtons?: readonly MouseButton[]
	readonly mouseDragButtons?: readonly MouseButton[]
	/** Additional single keys available outside editor continuations. */
	readonly namedKeys?: readonly string[]
	readonly commandChords?: readonly string[]
	readonly scroll?: boolean
	readonly inspect?: boolean
	readonly controls?: boolean
	readonly maxWaitMs?: number
	/** The same monotonic millisecond clock the tool uses to timestamp its frames. */
	readonly now?: () => number
}

function coordinateLimit({ maxCoordinate = MAX_COORDINATE }: ComputerCommandOptions): number {
	return Number.isSafeInteger(maxCoordinate) && maxCoordinate >= 0
		? Math.min(maxCoordinate, MAX_COORDINATE)
		: -1
}

function buttonFor(
	suffix: string | undefined,
	allowed?: readonly MouseButton[],
): MouseButton | undefined {
	// The original shorthand supports an implicit left button. Every explicit
	// button, including left, must be advertised for this particular action.
	if (allowed === undefined) return suffix === undefined ? 'left' : undefined
	const button = suffix ?? 'left'
	if (button !== 'left' && button !== 'right' && button !== 'middle') return
	return Array.isArray(allowed) && allowed.includes(button) ? button : undefined
}

function waitCommand(
	line: string,
	{ maxWaitMs, now }: ComputerCommandOptions,
): ActionInput | undefined {
	if (maxWaitMs === undefined || !Number.isSafeInteger(maxWaitMs) || maxWaitMs <= 0) return
	const sleep = /^sleep(0|[1-9][0-9]*)?$/u.exec(line)
	if (sleep) {
		const ms = sleep[1] === undefined ? DEFAULT_SLEEP_MS : Number(sleep[1])
		return ms <= maxWaitMs ? { type: 'wait', ms } : undefined
	}
	const wait = /^wait ([1-9][0-9]*)$/u.exec(line)
	if (!wait || !now) return
	const deadline = Number(wait[1])
	if (!Number.isSafeInteger(deadline)) return
	try {
		// Parse only a complete line. Preserve the deadline so review time
		// can be subtracted again when the tool actually executes.
		const current = now()
		if (!Number.isFinite(current) || current < 0 || deadline <= current) return
		const ms = Math.ceil(deadline - current)
		return ms <= maxWaitMs ? { type: 'wait', ms, until_ms: deadline } : undefined
	} catch {
		return undefined
	}
}

function point(value: string, limit: number): { x: number; y: number } | undefined {
	const match = /^(0|[1-9][0-9]*),(0|[1-9][0-9]*)$/u.exec(value)
	if (!match) return
	const x = Number(match[1])
	const y = Number(match[2])
	if (x > limit || y > limit) return
	return { x, y }
}

function zoomRegion(
	value: string,
	limit: number,
): { x: number; y: number; width: number; height: number } | undefined {
	const match = /^(0|[1-9][0-9]*),(0|[1-9][0-9]*),([1-9][0-9]*),([1-9][0-9]*)$/u.exec(value)
	if (!match) return
	const x = Number(match[1])
	const y = Number(match[2])
	const width = Number(match[3])
	const height = Number(match[4])
	if ([x, y, width, height].some((n) => n > limit)) return
	return { x, y, width, height }
}

function keyAction(frame: string, keys: string): ActionInput {
	return {
		type: 'key',
		keys,
		screenshot_id: frame,
		delivery_mode: 'foreground',
	}
}

type GesturePoint = { x: number; y: number }
export type ComputerPointResolver = (
	frame: string,
	from: GesturePoint | undefined,
	x: string,
	y: string,
) => GesturePoint | undefined

/** A move only describes a point on a specific screenshot. It never sends input. */
function gesturePoint(line: string | undefined, limit: number, resolve?: ComputerPointResolver) {
	if (!line) return
	const spaced = /^move (s[1-9][0-9]*) (\S+)$/u.exec(line)
	const compact = spaced ? undefined : /^move(\S+) (s[1-9][0-9]*)$/u.exec(line)
	const frame = spaced?.[1] ?? compact?.[2]
	const coordinates = spaced?.[2] ?? compact?.[1]
	if (!frame || !coordinates) return
	const at = point(coordinates, limit)
	if (at) return { frame, position: () => at }
	const pair = /^([+-]?(?:0|[1-9][0-9]*)),([+-]?(?:0|[1-9][0-9]*))$/u.exec(coordinates)
	if (!resolve || !pair?.[1] || !pair[2] || !/[+-]/u.test(coordinates)) return
	const x = pair[1]
	const y = pair[2]
	if (Math.abs(Number(x)) > limit || Math.abs(Number(y)) > limit) return
	// Only consult the frame's verified origin once the complete gesture is valid.
	const position = (from?: GesturePoint) => {
		try {
			const target = resolve(frame, from && { ...from }, x, y)
			if (!target) return
			const valid = (axis: number) => Number.isSafeInteger(axis) && axis >= 0 && axis <= limit
			if (!valid(target.x) || !valid(target.y)) return
			return { x: target.x, y: target.y }
		} catch {
			return undefined
		}
	}
	return { frame, position }
}

// A keyboard gesture never mutates global modifier state. Bind it to the
// first frame and return one ordinary, policy-checked foreground key action.
function keyboardGesture(
	lines: readonly string[],
	chords?: readonly string[],
): ActionInput | 'wait' | undefined {
	const hold = /^hold (ctrl|cmd) (s[1-9][0-9]*)$/u.exec(lines[0] ?? '')
	if (!hold || !Array.isArray(chords) || lines.length > 3) return
	const [, modifier, frame] = hold
	if (!frame || !chords.some((key) => typeof key === 'string' && key.startsWith(`${modifier}+`)))
		return
	if (lines.length === 1) return 'wait'
	const press = /^press (a|e|u|f|left|right)$/u.exec(lines[1] ?? '')
	if (!press) return
	const chord = `${modifier}+${press[1]}`
	if (!/^(?:ctrl\+[aeu]|cmd\+(?:left|right|f))$/u.test(chord) || !chords.includes(chord)) return
	if (lines.length === 2) return 'wait'
	return lines[2] === 'release' ? keyAction(frame, chord) : undefined
}

/** Parse complete, prefix-checked lines. A gesture becomes one reviewed action,
 * so a stalled or interrupted stream can never leave a button or modifier held. */
export function parseComputerGesture(
	lines: readonly string[],
	resolve?: ComputerPointResolver,
	options: ComputerCommandOptions = {},
): ActionInput | 'wait' | undefined {
	if (!lines.length || lines.length > 4 || lines.some((line) => line.length > MAX_LINE_LENGTH))
		return
	if (lines[0]?.startsWith('hold ')) return keyboardGesture(lines, options.commandChords)
	const limit = coordinateLimit(options)
	const start = gesturePoint(lines[0], limit, resolve)
	if (!start) return
	if (lines.length === 1) return 'wait'
	const gesture = /^(click|drag)(?: ([a-z]+))?$/u.exec(lines[1] ?? '')
	if (!gesture) return
	const click = gesture[1] === 'click'
	const button = buttonFor(gesture[2], click ? options.mouseClickButtons : options.mouseDragButtons)
	if (!button) return
	if (click) {
		if (lines.length !== 2) return
		const at = start.position()
		if (!at) return
		return {
			type: 'mouse_click',
			screenshot_id: start.frame,
			at,
			button,
		}
	}
	if (lines.length === 2) return 'wait'
	const end = gesturePoint(lines[2], limit, resolve)
	if (!end || end.frame !== start.frame) return
	if (lines.length === 3) return 'wait'
	if (lines[3] !== 'release') return
	const from = start.position()
	if (!from) return
	const to = end.position(from)
	if (!to || (to.x === from.x && to.y === from.y)) return
	return {
		type: 'mouse_drag',
		screenshot_id: start.frame,
		from,
		to,
		button,
	}
}

/** Parse one compact standalone-panel computer command (without its prefix or newline). */
export function parseComputerCommand(
	line: string,
	options: ComputerCommandOptions = {},
): ActionInput | undefined {
	if (line.length > MAX_LINE_LENGTH || /[\p{Cc}\u2028\u2029]/u.test(line)) return

	if (line === 'windows') return { type: 'list_windows' }
	if (line.startsWith('sleep') || line.startsWith('wait')) return waitCommand(line, options)

	let match = /^front ([^|]{1,160})\|(.{1,512})$/u.exec(line)
	if (match?.[1]?.trim() && match[2]?.trim())
		return {
			type: 'focus_window_by_title',
			app: match[1].trim(),
			title: match[2].trim(),
		}

	match = /^focus ([\w.:-]{1,64})$/u.exec(line)
	if (match?.[1]) return { type: 'focus_window', window_id: match[1] }

	match = /^view ([\w.:-]{1,64})$/u.exec(line)
	if (match?.[1]) return { type: 'screenshot', window_id: match[1] }

	match = /^inspect ([\w.:-]{1,64})$/u.exec(line)
	if (options.inspect !== false && match?.[1])
		return { type: 'screenshot', window_id: match[1], detail: 'high' }

	match = /^controls ([\w.:-]{1,64})$/u.exec(line)
	if (options.controls !== false && match?.[1])
		return { type: 'ui_snapshot', window_id: match[1], full: true }

	const limit = coordinateLimit(options)
	match = /^click (s[1-9][0-9]*) ([0-9]+,[0-9]+)(?: ([a-z]+))?$/u.exec(line)
	if (match?.[1] && match[2]) {
		const at = point(match[2], limit)
		const button = buttonFor(match[3], options.mouseClickButtons)
		if (at && button)
			return {
				type: 'mouse_click',
				screenshot_id: match[1],
				at,
				button,
			}
	}

	// One scroll command may move one axis. A second wheel event could
	// reach a different recipient after the first one changes the layout.
	if (options.scroll === true) {
		match =
			/^scroll([+-]?(?:0|[1-9][0-9]*))(?:,([+-]?(?:0|[1-9][0-9]*)))? (s[1-9][0-9]*) ([0-9]+,[0-9]+)$/u.exec(
				line,
			)
		if (match?.[3] && match[4]) {
			const dy = Number(match[1])
			const dx = Number(match[2] ?? 0)
			const at = point(match[4], limit)
			const amount = Math.abs(dy || dx)
			if (!at || (dy && dx) || !amount || amount > MAX_SCROLL_TICKS) return
			const direction = dy ? (dy > 0 ? 'up' : 'down') : dx > 0 ? 'right' : 'left'
			return { type: 'scroll', screenshot_id: match[3], at, direction, amount }
		}
	}

	match = /^scroll (s[1-9][0-9]*) ([0-9]+,[0-9]+) ([a-z]+) ([1-9][0-9]*)$/u.exec(line)
	if (options.scroll !== false && match?.[1] && match[2]) {
		const at = point(match[2], limit)
		const direction = match[3]
		const amount = Number(match[4])
		if (
			at &&
			amount <= MAX_SCROLL_TICKS &&
			(direction === 'up' || direction === 'down' || direction === 'left' || direction === 'right')
		)
			return { type: 'scroll', screenshot_id: match[1], at, direction, amount }
	}

	match = /^text (s[1-9][0-9]*) (.+)$/u.exec(line)
	if (match?.[1] && match[2])
		return {
			type: 'type_text',
			text: match[2],
			screenshot_id: match[1],
			delivery_mode: 'foreground',
		}

	match = /^backspace (s[1-9][0-9]*) ([1-9][0-9]*)$/u.exec(line)
	if (match?.[1] && match[2]) {
		const count = Number(match[2])
		if (count > 20) return
		if (count === 1) return keyAction(match[1], 'backspace')
		return {
			type: 'batch',
			screenshot_id: match[1],
			actions: Array.from({ length: count }, () => ({
				type: 'key',
				keys: 'backspace',
				delivery_mode: 'foreground' as const,
			})),
		}
	}

	match = /^key (s[1-9][0-9]*) (end|home|cmd\+right|cmd\+left|left|right|up|down)$/u.exec(line)
	if (match?.[1] && match[2]) return keyAction(match[1], match[2])

	match =
		/^key (s[1-9][0-9]*) (pageup|pagedown|tab|escape|backspace|space|enter|f(?:[1-9]|1[0-2]))$/u.exec(
			line,
		)
	if (
		match?.[1] &&
		match[2] &&
		Array.isArray(options.namedKeys) &&
		options.namedKeys.includes(match[2])
	) {
		const key = match[2]
		return keyAction(
			match[1],
			key === 'pageup' ? 'page_up' : key === 'pagedown' ? 'page_down' : key,
		)
	}

	match = /^zoom (s[1-9][0-9]*) (.+)$/u.exec(line)
	if (match?.[1] && match[2]) {
		const region = zoomRegion(match[2], limit)
		if (region) return { type: 'zoom', screenshot_id: match[1], region }
	}
	return undefined
}
