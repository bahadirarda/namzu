/**
 * the live service's drawing commands, read exactly as the live session sends them, and the inert picture each
 * one makes. A position is a pair of whole pixels of the picture the model sees, `[x, y]`. Nothing here
 * presses, types or reads anything.
 */

export interface PictureSize {
	readonly width: number
	readonly height: number
}
type Point = readonly [number, number]

interface Style {
	readonly color?: string
	readonly fill?: string
	readonly stroke?: string
	/** In pixels of the picture, like every size a command gives. */
	readonly width?: number
	readonly font?: Font
}
interface Font {
	readonly size: number
	readonly line: number
	readonly weight: number
}

export type LiveDrawing = {
	/** A drawing with the name of an earlier one takes its place. */
	readonly id?: string
	readonly style: Style
} & (
	| {
			readonly kind: 'box' | 'fill' | 'line' | 'platter'
			readonly from: Point
			readonly to: Point
	  }
	| { readonly kind: 'circle'; readonly center: Point; readonly radius: number }
	| {
			readonly kind: 'arc'
			readonly center: Point
			readonly radius: number
			readonly start: number
			readonly end: number
	  }
	| { readonly kind: 'polyline'; readonly points: readonly Point[] }
	| { readonly kind: 'label'; readonly at: Point; readonly text: string }
)

export const MAX_LABEL = 500
const MAX_POINTS = 256
const EDGE = 8
/** its own default stroke, in points of the display. */
const STROKE = 2

const COLORS: Readonly<Record<string, string>> = {
	black: '#000000',
	blue: '#42c7ff',
	brown: '#c39a6b',
	cyan: '#41f4ff',
	gray: '#a4acb8',
	green: '#55eea1',
	grey: '#a4acb8',
	indigo: '#8a8cff',
	mint: '#63e6d8',
	orange: '#ffa24e',
	pink: '#ff7eb6',
	primary: '#f6f8ff',
	purple: '#bf8aff',
	red: '#ff6a76',
	secondary: '#c8cdd9',
	teal: '#40c8d8',
	white: '#ffffff',
	yellow: '#ffe264',
}

/** The system's text styles in points, by the names the live session takes. */
const FONTS: Readonly<Record<string, Font>> = {
	largetitle: { size: 26, line: 32, weight: 400 },
	title1: { size: 22, line: 26, weight: 400 },
	title2: { size: 17, line: 22, weight: 400 },
	title3: { size: 15, line: 20, weight: 400 },
	headline: { size: 13, line: 16, weight: 700 },
	body: { size: 13, line: 16, weight: 400 },
	callout: { size: 12, line: 15, weight: 400 },
	subheadline: { size: 11, line: 14, weight: 400 },
	footnote: { size: 10, line: 13, weight: 400 },
	caption1: { size: 10, line: 13, weight: 400 },
	caption2: { size: 10, line: 13, weight: 500 },
}
const BODY = FONTS.body as Font

function only(value: Record<string, unknown>, required: string[], optional: string[]): boolean {
	return (
		required.every((key) => Object.hasOwn(value, key)) &&
		Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
	)
}

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value)
}

function point(value: unknown): Point | undefined {
	if (!Array.isArray(value) || value.length !== 2) return
	const [x, y] = value
	if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return
	return [x, y]
}

function color(value: unknown): string | undefined {
	if (typeof value !== 'string') return
	const name = value.trim().toLowerCase()
	if (/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/u.test(name)) return name
	return Object.hasOwn(COLORS, name) ? COLORS[name] : undefined
}

function style(value: unknown): Style | undefined {
	if (value === undefined || value === null) return {}
	if (!record(value) || !only(value, [], ['color', 'fill', 'stroke', 'width', 'text_style'])) return
	const result: { -readonly [K in keyof Style]: Style[K] } = {}
	for (const key of ['color', 'fill', 'stroke'] as const) {
		if (value[key] === undefined || value[key] === null) continue
		const found = color(value[key])
		if (!found) return
		result[key] = found
	}
	if (value.width !== undefined && value.width !== null) {
		if (typeof value.width !== 'number' || !Number.isFinite(value.width) || value.width <= 0) return
		result.width = Math.min(value.width, 200)
	}
	if (value.text_style !== undefined && value.text_style !== null) {
		if (typeof value.text_style !== 'string') return
		const name = value.text_style.replace(/[\s_-]/gu, '').toLowerCase()
		if (!Object.hasOwn(FONTS, name)) return
		result.font = FONTS[name]
	}
	return result
}

const SHAPES: Readonly<Record<string, 'box' | 'fill' | 'line' | 'platter'>> = {
	'computer.box': 'box',
	'computer.rect': 'box',
	'computer.fill': 'fill',
	'computer.line': 'line',
	'computer.platter': 'platter',
}

/** Undefined when the command does not draw. */
export function parseLiveDrawing(
	command: Record<string, unknown>,
): LiveDrawing | { readonly invalid: string } | undefined {
	const type = command.type
	if (typeof type !== 'string') return
	const shape = Object.hasOwn(SHAPES, type) ? SHAPES[type] : undefined
	if (
		!shape &&
		type !== 'computer.circle' &&
		type !== 'computer.arc' &&
		type !== 'computer.polyline' &&
		type !== 'computer.label'
	)
		return
	const optional = ['style', 'drawing_id']
	const named = command.drawing_id
	if (
		named !== undefined &&
		named !== null &&
		(typeof named !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/u.test(named))
	)
		return { invalid: 'A drawing needs a short plain name.' }
	const look = style(command.style)
	if (!look) return { invalid: 'The drawing has an unknown color, width or text style.' }
	const base = { style: look, ...(typeof named === 'string' ? { id: named } : {}) }
	const invalid = { invalid: 'The drawing needs whole positions inside the picture.' }
	if (shape) {
		const from = point(command.from)
		const to = point(command.to)
		if (!only(command, ['type', 'from', 'to'], optional) || !from || !to) return invalid
		const flat = from[0] === to[0]
		const level = from[1] === to[1]
		if (shape === 'line' ? flat && level : flat || level) return invalid
		return { ...base, kind: shape, from, to }
	}
	if (type === 'computer.polyline') {
		const { points: given } = command
		if (
			!only(command, ['type', 'points'], optional) ||
			!Array.isArray(given) ||
			given.length > MAX_POINTS
		)
			return invalid
		const points = given.map(point)
		const first = points[0]
		if (!first || !points.some((p) => p && (p[0] !== first[0] || p[1] !== first[1]))) return invalid
		if (!points.every((p) => p !== undefined)) return invalid
		return { ...base, kind: 'polyline', points: points as Point[] }
	}
	if (type === 'computer.label') {
		const at = point(command.at)
		if (!only(command, ['type', 'at', 'text'], optional) || !at) return invalid
		if (typeof command.text !== 'string') return { invalid: 'A label needs text.' }
		const text = command.text
			.replace(/\[\[sf:[a-zA-Z0-9.-]+\]\]/gu, '')
			.replace(/\r\n?|[\u2028\u2029]/gu, '\n')
			.replace(/\t/gu, ' ')
			.replace(/(?!\n)[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, '')
			.trim()
		if (!text || text.length > MAX_LABEL)
			return { invalid: `A label holds 1 to ${MAX_LABEL} characters.` }
		return { ...base, kind: 'label', at, text }
	}
	const center = point(command.center)
	const { radius } = command
	if (!center || typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0)
		return invalid
	if (type === 'computer.circle')
		return only(command, ['type', 'center', 'radius'], optional)
			? { ...base, kind: 'circle', center, radius }
			: invalid
	const { start_degrees: start, end_degrees: end } = command
	if (
		!only(command, ['type', 'center', 'radius', 'start_degrees', 'end_degrees'], optional) ||
		typeof start !== 'number' ||
		typeof end !== 'number' ||
		!Number.isFinite(start) ||
		!Number.isFinite(end) ||
		start === end
	)
		return invalid
	return { ...base, kind: 'arc', center, radius, start, end }
}

function escapeText(text: string): string {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

const WIDE =
	/[MWmw\p{Extended_Pictographic}\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u

/** About how wide a line is. The surface has no way to measure one before it is drawn. */
function textWidth(text: string, size: number): number {
	let width = 0
	for (const char of text)
		width += /\p{M}/u.test(char)
			? 0
			: /[ilıİj|!.,:;'\s]/u.test(char)
				? 0.3
				: WIDE.test(char)
					? 1
					: /\p{Lu}/u.test(char)
						? 0.69
						: 0.56
	return width * size
}

function wrapped(text: string, size: number, room: number): string[] {
	const lines: string[] = []
	for (const paragraph of text.split('\n')) {
		let line = ''
		for (const word of paragraph.split(' ')) {
			const next = line ? `${line} ${word}` : word
			if (line && textWidth(next, size) > room) {
				lines.push(line)
				line = word
			} else line = next
		}
		lines.push(line)
	}
	return lines
}

/**
 * The drawing as SVG in points of the display, or undefined when it lies outside the picture it was
 * placed on. Every value in it is a number made here, a color from a closed form, or escaped text.
 */
export function liveDrawingSvg(
	drawing: LiveDrawing,
	picture: PictureSize,
	display: PictureSize,
): string | undefined {
	if (![picture.width, picture.height, display.width, display.height].every((n) => n > 0)) return
	const scale = display.width / picture.width
	const inside = ([x, y]: Point) => x <= picture.width && y <= picture.height
	const n = (value: number) => Math.round(value * 100) / 100
	const at = ([x, y]: Point): [number, number] => [
		n(x * scale),
		n((y * display.height) / picture.height),
	]
	const { style: look } = drawing
	const stroke = look.stroke ?? look.color ?? COLORS.blue
	const width = n(look.width === undefined ? STROKE : Math.max(0.5, look.width * scale))
	// A thin dark edge under each line, so that it shows on a light window as well as on a dark one.
	const lines = (path: string, fill = 'none') =>
		`<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#131720" stroke-opacity=".45" stroke-width="${n(width + 2)}">${path}</g><g fill="${fill}" stroke="${stroke}" stroke-width="${width}">${path}</g></g>`
	switch (drawing.kind) {
		case 'line': {
			if (!inside(drawing.from) || !inside(drawing.to)) return
			const [x1, y1] = at(drawing.from)
			const [x2, y2] = at(drawing.to)
			return lines(`<path d="M ${x1} ${y1} L ${x2} ${y2}"/>`)
		}
		case 'box':
		case 'fill':
		case 'platter': {
			if (!inside(drawing.from) || !inside(drawing.to)) return
			const [ax, ay] = at(drawing.from)
			const [bx, by] = at(drawing.to)
			const w = n(Math.abs(bx - ax))
			const h = n(Math.abs(by - ay))
			const frame = `x="${Math.min(ax, bx)}" y="${Math.min(ay, by)}" width="${w}" height="${h}"`
			if (drawing.kind === 'platter')
				return `<rect ${frame} rx="${n(Math.min(16, w / 2, h / 2))}" fill="${look.fill ?? look.color ?? '#1b1e26'}" fill-opacity=".86" stroke="#ffffff" stroke-opacity=".18"/>`
			if (drawing.kind === 'fill') {
				const paint = look.fill ?? look.color ?? COLORS.blue
				const edge = look.stroke ? ` stroke="${look.stroke}" stroke-width="${width}"` : ''
				return `<rect ${frame} fill="${paint}"${edge}/>`
			}
			return lines(`<rect ${frame} rx="${n(Math.min(4, w / 2, h / 2))}"/>`, look.fill)
		}
		case 'circle':
		case 'arc': {
			if (!inside(drawing.center) || drawing.radius > Math.max(picture.width, picture.height))
				return
			const [cx, cy] = at(drawing.center)
			const r = n(Math.max(1, drawing.radius * scale))
			if (drawing.kind === 'circle')
				return lines(`<circle cx="${cx}" cy="${cy}" r="${r}"/>`, look.fill)
			// From the right, turning the way y grows. A whole turn has no two ends to draw between.
			const sweep = drawing.end - drawing.start
			if (Math.abs(sweep) >= 360) return lines(`<circle cx="${cx}" cy="${cy}" r="${r}"/>`)
			const end = (degrees: number) => {
				const angle = (degrees * Math.PI) / 180
				return `${n(cx + r * Math.cos(angle))} ${n(cy + r * Math.sin(angle))}`
			}
			return lines(
				`<path d="M ${end(drawing.start)} A ${r} ${r} 0 ${Math.abs(sweep) > 180 ? 1 : 0} ${sweep > 0 ? 1 : 0} ${end(drawing.end)}"/>`,
			)
		}
		case 'polyline': {
			if (!drawing.points.every(inside)) return
			return lines(`<path d="M ${drawing.points.map((p) => at(p).join(' ')).join(' L ')}"/>`)
		}
		case 'label': {
			if (!inside(drawing.at)) return
			const [x, y] = at(drawing.at)
			const font = look.font ?? BODY
			// The point is the top left corner. A line that would leave the display wraps, and a label too
			// close to an edge moves in, so that all of it can be read.
			const room = Math.max(display.width - x - EDGE, Math.min(280, display.width - 2 * EDGE))
			const text = wrapped(drawing.text, font.size, room)
			const wide = Math.max(...text.map((line) => textWidth(line, font.size)))
			const left = n(Math.max(0, Math.min(x, display.width - EDGE - wide)))
			const top = Math.max(0, Math.min(y, display.height - EDGE - text.length * font.line))
			const paint = look.color ?? COLORS.primary
			const edge = paint === COLORS.black ? '#ffffff' : '#131720'
			const rows = text
				.map(
					(line, i) =>
						`<tspan x="${left}" y="${n(top + i * font.line + font.line * 0.78)}">${escapeText(line)}</tspan>`,
				)
				.join('')
			return `<text font-family="system-ui,sans-serif" font-size="${font.size}" font-weight="${font.weight}" fill="${paint}" stroke="${edge}" stroke-opacity=".7" stroke-width="3" stroke-linejoin="round" paint-order="stroke" xml:space="preserve">${rows}</text>`
		}
	}
}
