import type { ControlMark } from './control-ink.js'

const colors = {
	black: true,
	blue: true,
	cyan: true,
	gray: true,
	green: true,
	orange: true,
	primary: true,
	purple: true,
	red: true,
	secondary: true,
	white: true,
	yellow: true,
} satisfies Record<NonNullable<ControlMark['color']>, true>

function point(value: unknown) {
	if (
		typeof value !== 'string' ||
		!/^(?:0|[1-9][0-9]{0,2}|1000),(?:0|[1-9][0-9]{0,2}|1000)$/u.test(value)
	)
		return
	const [x, y] = value.split(',').map(Number)
	return { x, y }
}

/** Decode a single inert drawing. Never forward peer-supplied text or options. */
export function parseLiveMark(input: unknown): ControlMark | 'clear' | undefined {
	if (!input || typeof input !== 'object' || Array.isArray(input)) return
	const proto = Object.getPrototypeOf(input)
	if (proto !== Object.prototype && proto !== null) return
	const keys = Reflect.ownKeys(input)
	if (
		keys.some((key) => !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, 'value'))
	)
		return
	const mark = input as Record<string, unknown>
	if (!Object.hasOwn(mark, 'kind') || !Object.hasOwn(mark, 'shape') || mark.kind !== 'mark') return
	const kind = mark.shape
	if (kind === 'clear') return keys.length === 2 ? 'clear' : undefined
	if (kind !== 'circle' && kind !== 'arrow' && kind !== 'line' && kind !== 'box') return
	const end = kind === 'circle' ? 'radius' : 'to'
	if (
		keys.some(
			(key) => key !== 'kind' && key !== 'shape' && key !== 'at' && key !== 'color' && key !== end,
		)
	)
		return
	const at = Object.hasOwn(mark, 'at') && point(mark.at)
	if (!at) return
	const result: ControlMark = { kind, ...at }
	if (Object.hasOwn(mark, 'color')) {
		if (typeof mark.color !== 'string' || !Object.hasOwn(colors, mark.color)) return
		result.color = mark.color as keyof typeof colors
	}
	if (kind === 'circle') {
		if (Object.hasOwn(mark, 'radius')) {
			const radius = mark.radius
			if (typeof radius !== 'number' || !Number.isInteger(radius) || radius < 4 || radius > 120)
				return
			result.radius = radius
		}
		return result
	}
	const to = Object.hasOwn(mark, 'to') && point(mark.to)
	if (!to || (to.x === at.x && to.y === at.y)) return
	if (kind === 'box' && (to.x === at.x || to.y === at.y)) return
	return { ...result, x2: to.x, y2: to.y }
}
