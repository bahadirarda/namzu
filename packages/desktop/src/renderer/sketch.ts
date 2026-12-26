/**
 * Marks drawn over a picture, in the picture's own pixels, and how they are painted. Nothing here
 * knows where the picture came from, so anything that can be drawn on can use it.
 */

export type Point = readonly [x: number, y: number]
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse'
export type Tool = 'pen' | ShapeKind | 'text' | 'note'

export type Mark =
	| { kind: 'pen'; points: Point[]; color: string; width: number }
	| { kind: ShapeKind; from: Point; to: Point; color: string; width: number }
	| { kind: 'text'; at: Point; text: string; color: string; width: number }
	/** A numbered pin; its words go beside the picture, not onto it. */
	| { kind: 'note'; at: Point; text: string; color: string }

export const COLORS = [
	{ name: 'Green', value: '#8cff5a' },
	{ name: 'Red', value: '#ef4444' },
	{ name: 'Blue', value: '#3b82f6' },
	{ name: 'Black', value: '#111111' },
	{ name: 'White', value: '#ffffff' },
] as const

export const WIDTHS = [
	{ name: 'Thin', value: 2 },
	{ name: 'Medium', value: 4 },
	{ name: 'Thick', value: 8 },
	{ name: 'Extra thick', value: 12 },
] as const

export interface Size {
	width: number
	height: number
}

/** A stroke of width 1 in picture pixels: a large picture is shown small, so its marks are larger. */
export const unitOf = ({ width, height }: Size) => Math.max(1, Math.max(width, height) / 1000)

export const textSize = (width: number, unit: number) => (12 + width * 3) * unit
export const pinRadius = (unit: number) => 13 * unit

/** Black on a light ink, white on a dark one. */
function contrast(color: string): string {
	const hex = color.replace('#', '')
	const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
	return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#ffffff'
}

/** The pins of these marks, numbered after the `taken` ones the picture already carries. */
export function pins(marks: readonly Mark[], taken: number) {
	return marks
		.flatMap((mark) => (mark.kind === 'note' ? [mark] : []))
		.map((mark, index) => ({
			mark,
			number: taken + index + 1,
		}))
}

export function paintMarks(
	context: CanvasRenderingContext2D,
	marks: readonly Mark[],
	size: Size,
	taken = 0,
): void {
	const unit = unitOf(size)
	let note = taken
	for (const mark of marks) {
		context.save()
		context.lineCap = 'round'
		context.lineJoin = 'round'
		context.strokeStyle = mark.color
		context.fillStyle = mark.color
		if (mark.kind !== 'note') context.lineWidth = mark.width * unit
		if (mark.kind === 'pen') {
			const [first, ...rest] = mark.points
			if (first) {
				context.beginPath()
				context.moveTo(first[0], first[1])
				for (const [x, y] of rest) context.lineTo(x, y)
				// A single press is a dot.
				if (!rest.length) context.lineTo(first[0] + 0.01, first[1])
				context.stroke()
			}
		} else if (mark.kind === 'text') {
			context.font = `600 ${textSize(mark.width, unit)}px sans-serif`
			context.textBaseline = 'top'
			// An edge of the other shade keeps the words readable on any picture.
			context.lineWidth = 3 * unit
			context.strokeStyle = contrast(mark.color)
			context.strokeText(mark.text, mark.at[0], mark.at[1])
			context.fillText(mark.text, mark.at[0], mark.at[1])
		} else if (mark.kind === 'note') {
			note += 1
			const radius = pinRadius(unit)
			context.beginPath()
			context.arc(mark.at[0], mark.at[1], radius, 0, Math.PI * 2)
			context.fill()
			context.lineWidth = 2 * unit
			context.strokeStyle = contrast(mark.color)
			context.stroke()
			context.fillStyle = contrast(mark.color)
			context.font = `700 ${radius * 1.15}px sans-serif`
			context.textAlign = 'center'
			context.textBaseline = 'middle'
			context.fillText(String(note), mark.at[0], mark.at[1] + radius * 0.06)
		} else {
			const [x1, y1] = mark.from
			const [x2, y2] = mark.to
			context.beginPath()
			if (mark.kind === 'rect') context.rect(x1, y1, x2 - x1, y2 - y1)
			else if (mark.kind === 'ellipse')
				context.ellipse(
					(x1 + x2) / 2,
					(y1 + y2) / 2,
					Math.abs(x2 - x1) / 2,
					Math.abs(y2 - y1) / 2,
					0,
					0,
					Math.PI * 2,
				)
			else {
				context.moveTo(x1, y1)
				context.lineTo(x2, y2)
			}
			context.stroke()
			if (mark.kind === 'arrow') {
				const angle = Math.atan2(y2 - y1, x2 - x1)
				const head = Math.min(Math.hypot(x2 - x1, y2 - y1), (10 + mark.width * 2) * unit)
				context.beginPath()
				for (const side of [-1, 1]) {
					context.moveTo(x2, y2)
					context.lineTo(
						x2 - head * Math.cos(angle + (side * Math.PI) / 7),
						y2 - head * Math.sin(angle + (side * Math.PI) / 7),
					)
				}
				context.stroke()
			}
		}
		context.restore()
	}
}

/** What was done, so it can be taken back and put again. */
export interface History {
	marks: readonly Mark[]
	past: readonly (readonly Mark[])[]
	future: readonly (readonly Mark[])[]
}

export const EMPTY_HISTORY: History = { marks: [], past: [], future: [] }

export const change = (history: History, marks: readonly Mark[]): History => ({
	marks,
	past: [...history.past, history.marks],
	future: [],
})

export function undo(history: History): History {
	const marks = history.past.at(-1)
	if (!marks) return history
	return { marks, past: history.past.slice(0, -1), future: [history.marks, ...history.future] }
}

export function redo(history: History): History {
	const [marks, ...future] = history.future
	if (!marks) return history
	return { marks, past: [...history.past, history.marks], future }
}
