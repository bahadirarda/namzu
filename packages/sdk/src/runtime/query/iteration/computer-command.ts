import type { ActionInput } from '../../../tools/builtins/computer-use.js'

const MAX_LINE_LENGTH = 4_000
const MAX_COORDINATE = 100_000
const MAX_SCROLL_TICKS = 50

function point(value: string): { x: number; y: number } | undefined {
	const match = /^(0|[1-9][0-9]*),(0|[1-9][0-9]*)$/u.exec(value)
	if (!match) return
	const x = Number(match[1])
	const y = Number(match[2])
	if (x > MAX_COORDINATE || y > MAX_COORDINATE) return
	return { x, y }
}

function zoomRegion(
	value: string,
): { x: number; y: number; width: number; height: number } | undefined {
	const match = /^(0|[1-9][0-9]*),(0|[1-9][0-9]*),([1-9][0-9]*),([1-9][0-9]*)$/u.exec(value)
	if (!match) return
	const x = Number(match[1])
	const y = Number(match[2])
	const width = Number(match[3])
	const height = Number(match[4])
	if ([x, y, width, height].some((n) => n > MAX_COORDINATE)) return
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
function gesturePoint(line: string | undefined, resolve?: ComputerPointResolver) {
	if (!line) return
	const spaced = /^move (s[1-9][0-9]*) (\S+)$/u.exec(line)
	const compact = spaced ? undefined : /^move(\S+) (s[1-9][0-9]*)$/u.exec(line)
	const frame = spaced?.[1] ?? compact?.[2]
	const coordinates = spaced?.[2] ?? compact?.[1]
	if (!frame || !coordinates) return
	const at = point(coordinates)
	if (at) return { frame, position: () => at }
	const pair = /^([+-]?(?:0|[1-9][0-9]*)),([+-]?(?:0|[1-9][0-9]*))$/u.exec(coordinates)
	if (!resolve || !pair?.[1] || !pair[2] || !/[+-]/u.test(coordinates)) return
	const x = pair[1]
	const y = pair[2]
	if (Math.abs(Number(x)) > MAX_COORDINATE || Math.abs(Number(y)) > MAX_COORDINATE) return
	// Only consult the frame's verified origin once the complete gesture is valid.
	const position = (from?: GesturePoint) => {
		try {
			const target = resolve(frame, from && { ...from }, x, y)
			if (!target) return
			const valid = (axis: number) =>
				Number.isSafeInteger(axis) && axis >= 0 && axis <= MAX_COORDINATE
			if (!valid(target.x) || !valid(target.y)) return
			return { x: target.x, y: target.y }
		} catch {
			return undefined
		}
	}
	return { frame, position }
}

/** Parse complete, prefix-checked lines. A drag becomes one reviewed action,
 * so a stalled or interrupted stream can never leave a button held down. */
export function parseComputerGesture(
	lines: readonly string[],
	resolve?: ComputerPointResolver,
): ActionInput | 'wait' | undefined {
	if (!lines.length || lines.length > 4 || lines.some((line) => line.length > MAX_LINE_LENGTH))
		return
	const start = gesturePoint(lines[0], resolve)
	if (!start) return
	if (lines.length === 1) return 'wait'
	if (lines.length === 2 && lines[1] === 'click') {
		const at = start.position()
		if (!at) return
		return {
			type: 'mouse_click',
			screenshot_id: start.frame,
			at,
			button: 'left',
		}
	}
	if (lines[1] !== 'drag') return
	if (lines.length === 2) return 'wait'
	const end = gesturePoint(lines[2], resolve)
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
		button: 'left',
	}
}

/** Parse one compact standalone-panel computer command (without its prefix or newline). */
export function parseComputerCommand(line: string): ActionInput | undefined {
	if (line.length > MAX_LINE_LENGTH || /[\p{Cc}\u2028\u2029]/u.test(line)) return

	if (line === 'windows') return { type: 'list_windows' }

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
	if (match?.[1]) return { type: 'screenshot', window_id: match[1], detail: 'high' }

	match = /^controls ([\w.:-]{1,64})$/u.exec(line)
	if (match?.[1]) return { type: 'ui_snapshot', window_id: match[1], full: true }

	match = /^click (s[1-9][0-9]*) ([0-9]+,[0-9]+)$/u.exec(line)
	if (match?.[1] && match[2]) {
		const at = point(match[2])
		if (at)
			return {
				type: 'mouse_click',
				screenshot_id: match[1],
				at,
				button: 'left',
			}
	}

	match = /^scroll (s[1-9][0-9]*) ([0-9]+,[0-9]+) ([a-z]+) ([1-9][0-9]*)$/u.exec(line)
	if (match?.[1] && match[2]) {
		const at = point(match[2])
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

	match = /^zoom (s[1-9][0-9]*) (.+)$/u.exec(line)
	if (match?.[1] && match[2]) {
		const region = zoomRegion(match[2])
		if (region) return { type: 'zoom', screenshot_id: match[1], region }
	}
	return undefined
}
