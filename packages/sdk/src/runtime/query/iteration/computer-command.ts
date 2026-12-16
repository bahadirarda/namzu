import type { ActionInput } from '../../../tools/builtins/computer-use.js'

const MAX_LINE_LENGTH = 4_000
const MAX_COORDINATE = 100_000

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

/** Parse one compact standalone-panel computer command (without its prefix or newline). */
export function parseComputerCommand(line: string): ActionInput | undefined {
	if (line.length > MAX_LINE_LENGTH || /[\p{Cc}\u2028\u2029]/u.test(line)) return

	if (line === 'windows') return { type: 'list_windows' }

	let match = /^front ([^|]{1,160})\|(.{1,512})$/u.exec(line)
	if (match?.[1]?.trim() && match[2]?.trim())
		return { type: 'focus_window_by_title', app: match[1].trim(), title: match[2].trim() }

	match = /^focus ([\w.:-]{1,64})$/u.exec(line)
	if (match?.[1]) return { type: 'focus_window', window_id: match[1] }

	match = /^view ([\w.:-]{1,64})$/u.exec(line)
	if (match?.[1]) return { type: 'screenshot', window_id: match[1] }

	match = /^inspect ([\w.:-]{1,64})$/u.exec(line)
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
