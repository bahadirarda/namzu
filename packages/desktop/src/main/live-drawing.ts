/**
 * The drawing commands, read exactly as the live session sends them, and the inert picture each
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
			/** A platter's corner radius, in pixels of the picture. */
			readonly radius?: number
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
/** The family of every text on the board: the system's own, which on a Mac is San
 * Francisco and on Windows Segoe UI. */
export const TEXT_FONT = "system-ui,'Segoe UI',sans-serif"
const MAX_POINTS = 256
/** The default stroke, in points of the display. */
const STROKE = 2
/** The corner radius of a platter that names none, in pixels of the picture. */
const PLATTER_RADIUS = 20

/** One color for each appearance. The page it is drawn in says which one holds. */
const either = (light: string, dark: string) => `light-dark(${light},${dark})`
const RED = either('#ff3b30', '#ff453a')
const GRAY = either('#8e8e93', '#98989d')
const LABEL = either('#000000d9', '#ffffffd9')

/** macOS's own system colors by the names a command may give, and a few more. `accent` is the person's,
 * which the page is given. */
const COLORS: Readonly<Record<string, string>> = {
	red: RED,
	orange: either('#ff9500', '#ff9f0a'),
	yellow: either('#ffcc00', '#ffd60a'),
	green: either('#28cd41', '#32d74b'),
	cyan: either('#55bef0', '#5ac8f5'),
	blue: either('#007aff', '#0a84ff'),
	purple: either('#af52de', '#bf5af2'),
	pink: either('#ff2d55', '#ff375f'),
	white: '#ffffff',
	black: '#000000',
	gray: GRAY,
	grey: GRAY,
	brown: either('#a2845e', '#ac8e68'),
	indigo: either('#5856d6', '#5e5ce6'),
	mint: either('#00c7be', '#63e6e2'),
	teal: either('#59adc4', '#6ac4dc'),
	primary: LABEL,
	secondary: either('#00000080', '#ffffff8c'),
	tertiary: either('#00000042', '#ffffff40'),
	quaternary: either('#0000001a', '#ffffff1a'),
	primaryfill: either('#0000001a', '#ffffff1a'),
	secondaryfill: either('#00000014', '#ffffff14'),
	tertiaryfill: either('#0000000d', '#ffffff0d'),
	quaternaryfill: either('#00000008', '#ffffff08'),
	accent: 'var(--accent)',
	link: either('#0068da', '#419cff'),
	separator: either('#0000001a', '#ffffff1a'),
	placeholder: either('#00000040', '#ffffff40'),
}

/** The system's text styles in points, by the names a command may give. */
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

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value)
}

function point(value: unknown): Point | undefined {
	if (!Array.isArray(value) || value.length !== 2) return
	const [x, y] = value
	if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return
	return [x, y]
}

/** A color name or #RRGGBB(AA) as the value the page paints with, or undefined for anything else. */
export function liveColor(value: unknown): string | undefined {
	if (typeof value !== 'string') return
	const name = value.trim().toLowerCase()
	if (/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/u.test(name)) return name
	return Object.hasOwn(COLORS, name) ? COLORS[name] : undefined
}

function style(value: unknown): Style | undefined {
	if (value === undefined || value === null) return {}
	if (!record(value)) return
	const result: { -readonly [K in keyof Style]: Style[K] } = {}
	for (const key of ['color', 'fill', 'stroke'] as const) {
		if (value[key] === undefined || value[key] === null) continue
		const found = liveColor(value[key])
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

/** The symbol a label's words may end in while it is still being written. */
const PARTIAL_SYMBOL = /\[\[(?:s(?:f(?::[a-zA-Z0-9.-]*\]?)?)?)?$|\[$/u

/** A label as far as its words have come, or undefined while there is nothing that can be drawn. */
export function previewLiveLabel(
	at: unknown,
	text: string,
	style: unknown,
): LiveDrawing | undefined {
	const drawing = parseLiveDrawing({
		type: 'computer.label',
		at,
		text: text.replace(PARTIAL_SYMBOL, ''),
		...(style === undefined ? {} : { style }),
	})
	return drawing && !('invalid' in drawing) ? drawing : undefined
}

/** Undefined when the command does not draw. When a command is decoded, a field it does not know
 * is ignored. */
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
		const panel = shape === 'platter'
		// Only a panel has corners to round: a radius is refused on any other shape.
		if (!from || !to || (!panel && command.radius !== undefined && command.radius !== null))
			return invalid
		const flat = from[0] === to[0]
		const level = from[1] === to[1]
		if (shape === 'line' ? flat && level : flat || level) return invalid
		const corner = command.radius
		if (corner === undefined || corner === null) return { ...base, kind: shape, from, to }
		if (typeof corner !== 'number' || !Number.isFinite(corner) || corner < 0) return invalid
		return { ...base, kind: shape, from, to, radius: corner }
	}
	if (type === 'computer.polyline') {
		const { points: given } = command
		if (!Array.isArray(given) || given.length > MAX_POINTS) return invalid
		const points = given.map(point)
		const first = points[0]
		if (!first || !points.some((p) => p && (p[0] !== first[0] || p[1] !== first[1]))) return invalid
		if (!points.every((p) => p !== undefined)) return invalid
		return { ...base, kind: 'polyline', points: points as Point[] }
	}
	if (type === 'computer.label') {
		const at = point(command.at)
		if (!at) return invalid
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
	if (type === 'computer.circle') return { ...base, kind: 'circle', center, radius }
	const { start_degrees: start, end_degrees: end } = command
	if (
		typeof start !== 'number' ||
		typeof end !== 'number' ||
		!Number.isFinite(start) ||
		!Number.isFinite(end) ||
		start === end
	)
		return invalid
	return { ...base, kind: 'arc', center, radius, start, end }
}

/** A paragraph runs the way its first letter does. */
function rightToLeft(text: string): boolean {
	const first = /\p{L}/u.exec(text)?.[0] ?? ''
	return /[\p{sc=Arab}\p{sc=Hebr}\p{sc=Syrc}\p{sc=Thaa}\p{sc=Nkoo}\p{sc=Adlm}]/u.test(first)
}

function escapeText(text: string): string {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** A platter's corner radius, never more than half a side: `scale` is the smaller of the two from
 * the picture's pixels to the points its sides are in. */
function platterCorner(
	radius: number | undefined,
	scale: number,
	width: number,
	height: number,
): number {
	return Math.max(0, Math.min((radius ?? PLATTER_RADIUS) * scale, width / 2, height / 2))
}

/** What the person can act on: a platter's frame and the radius of its corners, and the point a label was placed at. In points of
 * the display. */
export type DrawingPlace =
	| {
			readonly kind: 'platter'
			x: number
			y: number
			width: number
			height: number
			readonly radius: number
	  }
	| { readonly kind: 'label'; x: number; y: number }

export function drawingPlace(
	drawing: LiveDrawing,
	picture: PictureSize,
	display: PictureSize,
): DrawingPlace | undefined {
	const sx = display.width / picture.width
	const sy = display.height / picture.height
	if (drawing.kind === 'label')
		return { kind: 'label', x: drawing.at[0] * sx, y: drawing.at[1] * sy }
	if (drawing.kind !== 'platter') return
	const { from, to } = drawing
	const width = Math.abs(to[0] - from[0]) * sx
	const height = Math.abs(to[1] - from[1]) * sy
	return {
		kind: 'platter',
		x: Math.min(from[0], to[0]) * sx,
		y: Math.min(from[1], to[1]) * sy,
		width,
		height,
		radius: platterCorner(drawing.radius, Math.min(sx, sy), width, height),
	}
}

/** Style properties: a color that follows the appearance is read only as one. */
function css(properties: Record<string, string | number>): string {
	return `style="${Object.entries(properties)
		.map(([name, value]) => `${name}:${value}`)
		.join(';')}"`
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
	// Sizes follow the smaller of the two axes.
	const smaller = Math.min(scale, display.height / picture.height)
	const stroke = look.stroke ?? look.color ?? RED
	const width = n(look.width === undefined ? STROKE : Math.max(0.5, look.width * smaller))
	// A thin dark edge under each line, so that it shows on a light window as well as on a dark one.
	const lines = (path: string, fill = 'none') =>
		`<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#131720" stroke-opacity=".45" stroke-width="${n(width + 2)}">${path}</g><g ${css({ fill, stroke })} stroke-width="${width}">${path}</g></g>`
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
			if (drawing.kind === 'platter') {
				const corner = platterCorner(drawing.radius, smaller, w, h)
				// A material that follows the appearance, lifted from what lies under it.
				const paint = look.fill ?? look.color ?? either('#f6f6f8', '#1e2026')
				return `<rect ${frame} rx="${n(corner)}" ${css({ fill: paint, filter: 'drop-shadow(0 5px 16px rgba(0,0,0,.22))' })} fill-opacity=".86" stroke="#ffffff" stroke-opacity=".18"/>`
			}
			if (drawing.kind === 'fill') {
				const paint = look.fill ?? look.color ?? RED
				const edge = look.stroke ? { stroke: look.stroke } : undefined
				return `<rect ${frame} ${css({ fill: paint, ...edge })}${edge ? ` stroke-width="${width}"` : ''}/>`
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
			// From the right, always turning the way y grows: an end before the start
			// goes the long way round. A whole turn has no two ends to draw between.
			const given = drawing.end - drawing.start
			const sweep = ((given % 360) + 360) % 360
			if (sweep === 0) return lines(`<circle cx="${cx}" cy="${cy}" r="${r}"/>`)
			const end = (degrees: number) => {
				const angle = (degrees * Math.PI) / 180
				return `${n(cx + r * Math.cos(angle))} ${n(cy + r * Math.sin(angle))}`
			}
			return lines(
				`<path d="M ${end(drawing.start)} A ${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${end(drawing.end)}"/>`,
			)
		}
		case 'polyline': {
			if (!drawing.points.every(inside)) return
			return lines(`<path d="M ${drawing.points.map((p) => at(p).join(' ')).join(' L ')}"/>`)
		}
		case 'label': {
			if (!inside(drawing.at)) return
			const [left, top] = at(drawing.at)
			const font = look.font ?? BODY
			// The point is the top left corner and stays it while the words arrive: a line
			// does not wrap and nothing moves the label. Its letters have no outline or shadow.
			const paint = look.color ?? LABEL
			// Each line is a paragraph of its own. One read from right to left ends where it begins on the
			// screen: at the same corner.
			return drawing.text
				.split('\n')
				.map((line, i) => {
					const turned = rightToLeft(line) ? ' direction="rtl" text-anchor="end"' : ''
					return `<text font-family="${TEXT_FONT}" font-size="${font.size}" font-weight="${font.weight}" ${css({ fill: paint })}${turned} xml:space="preserve"><tspan x="${left}" y="${n(top + i * font.line + font.line * 0.78)}">${escapeText(line)}</tspan></text>`
				})
				.join('')
		}
	}
}
