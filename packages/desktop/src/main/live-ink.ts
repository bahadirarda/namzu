/**
 * the live service's freehand ink, read as the live session sends it: `computer.ink` with a tool, an optional
 * gesture, color, size and speed, points written `"X,Y"` and, for hand text, the words. A point is in
 * whole pixels of the picture; a part with a sign is counted from where the tool last was. Nothing
 * here draws, presses or types: it says what to put on the board.
 */

import { type PictureSize, liveColor } from './live-drawing.js'

const PENS = ['pen', 'pen2', 'pen3', 'pen4', 'pen5', 'pen6', 'pen7'] as const
const TOOLS: ReadonlySet<string> = new Set([...PENS, 'eraser', 'selection', 'bg', 'text1'])
type Tool = (typeof PENS)[number] | 'eraser' | 'selection' | 'bg' | 'text1'
const GESTURES: ReadonlySet<string> = new Set([
	'stroke',
	'hold',
	'lift',
	'move',
	'down',
	'on',
	'off',
	'copy',
	'cut',
	'paste',
])
type Gesture = 'stroke' | 'hold' | 'lift' | 'move' | 'down' | 'on' | 'off'

/** As in the live session: the most points of one command, and the most characters of one hand text. */
export const MAX_INK_POINTS = 2048
export const MAX_INK_TEXT = 4096
const MAX_SIZE = 200
/** the live service's widths, in points of the display. For hand text it is the size of the letters. */
const PEN_WIDTH = 8.36
const WIDE = 30
const TEXT_SIZE = 18
/** Points of the display in a second, and how much faster than that the live session plays by default. */
const SPEED = 480
const SPEED_FACTOR = 4

interface Offset {
	readonly value: number
	readonly relative: boolean
}

export interface InkCommand {
	readonly tool: Exclude<Tool, 'selection'>
	readonly gesture?: Gesture
	/** The value the board paints with. */
	readonly color?: string
	readonly size?: number
	readonly speed?: number
	readonly points: readonly (readonly [Offset, Offset])[]
	readonly text?: string
}

/** A place as parts of the picture's width and height, from 0 to 1. */
export type InkPoint = readonly [number, number]

export type InkOp =
	| {
			readonly kind: 'stroke'
			readonly layer: 'ink' | 'marker' | 'erase'
			readonly color: string
			/** Points of the display. */
			readonly width: number
			/** Points of the display in a second. */
			readonly speed: number
			readonly points: readonly InkPoint[]
			/** The command still arriving this is part of: what it draws comes off if it is refused. */
			readonly draft?: string
			/** The command that arrived in parts and whose rest this is. */
			readonly finishes?: string
	  }
	| {
			readonly kind: 'text'
			/** Names words that are still arriving, so that more of them take their place. */
			readonly key?: string
			readonly live?: true
			readonly at: InkPoint
			readonly text: string
			/** Absent, the board picks what reads on what lies behind the words. */
			readonly color?: string
			readonly size: number
			/** A color, or `system` for the system's own background. */
			readonly background?: string
	  }
	/** What arrived of a command that did not run comes off the board again. */
	| { readonly kind: 'drop'; readonly key: string }

export type InkParse = InkCommand | { readonly invalid: string }

function part(text: string): Offset | undefined {
	if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(text)) return
	const value = Number(text)
	if (!Number.isFinite(value)) return
	return { value, relative: text.startsWith('+') || text.startsWith('-') }
}

export function parseInk(command: Record<string, unknown>): InkParse {
	// As the live session decodes it: a field it does not know is ignored, and one that is null is left out.
	const given = Object.fromEntries(Object.entries(command).filter(([, value]) => value !== null))
	const { tool, gesture, color, size, speed, text } = given
	if (typeof tool !== 'string' || !TOOLS.has(tool)) return { invalid: 'Unknown ink tool.' }
	if (tool === 'selection') return { invalid: 'The selection tool is not available here.' }
	if (gesture !== undefined && (typeof gesture !== 'string' || !GESTURES.has(gesture)))
		return { invalid: 'Unknown ink gesture.' }
	if (gesture === 'copy' || gesture === 'cut' || gesture === 'paste')
		return { invalid: 'Copying and pasting ink is not available here.' }
	const paint = color === undefined ? undefined : liveColor(color)
	if (color !== undefined && !paint) return { invalid: 'Unknown ink color.' }
	if (size !== undefined && (typeof size !== 'number' || !Number.isFinite(size) || size <= 0))
		return { invalid: 'The ink size must be a number above zero.' }
	if (speed !== undefined && (typeof speed !== 'number' || !(speed >= 1 && speed <= 10_000)))
		return { invalid: 'The ink speed must be from 1 to 10000.' }
	// Turning backgrounds on or off takes no points, so their list may be left out.
	const points =
		given.points === undefined && tool === 'bg' && (gesture === 'on' || gesture === 'off')
			? []
			: given.points
	if (!Array.isArray(points) || points.length > MAX_INK_POINTS)
		return { invalid: `Ink takes a list of at most ${MAX_INK_POINTS} points.` }
	const read: (readonly [Offset, Offset])[] = []
	for (const point of points) {
		const parts = typeof point === 'string' ? point.split(',') : []
		const x = parts.length === 2 ? part(parts[0] as string) : undefined
		const y = parts.length === 2 ? part(parts[1] as string) : undefined
		if (!x || !y) return { invalid: 'Every ink point is written "X,Y".' }
		read.push([x, y])
	}
	const words =
		typeof text === 'string'
			? text.replace(/\t/gu, ' ').replace(/(?![\n\r])[\p{Cc}\uFFFE\uFFFF]/gu, '')
			: undefined
	if (tool === 'text1') {
		if (gesture !== undefined && gesture !== 'stroke' && gesture !== 'hold')
			return { invalid: 'Hand text takes no gesture.' }
		if (speed !== undefined) return { invalid: 'Hand text takes no speed.' }
		if (read.length > 1) return { invalid: 'Use one starting point per text.' }
		if (!words?.trim() || words.length > MAX_INK_TEXT || /[\n\r\u2028\u2029]/u.test(words))
			return { invalid: `Hand text is one line of 1 to ${MAX_INK_TEXT} characters.` }
	} else {
		if (text !== undefined) return { invalid: 'Only hand text takes words.' }
		if (tool === 'bg') {
			if (!gesture || gesture === 'stroke' || gesture === 'hold')
				return { invalid: 'The highlighter takes move, down, lift, on or off.' }
			if ((gesture === 'on' || gesture === 'off') && read.length)
				return { invalid: 'Turning text backgrounds on or off takes no points.' }
		} else if (gesture && gesture !== 'stroke' && gesture !== 'hold' && gesture !== 'lift')
			return { invalid: 'Move, down, on and off are for the highlighter.' }
		if (!read.length && (!gesture || gesture === 'stroke' || gesture === 'move'))
			return { invalid: 'Supply at least one drawing point.' }
	}
	return {
		tool: tool as InkCommand['tool'],
		...(gesture ? { gesture: gesture as Gesture } : {}),
		...(paint ? { color: paint } : {}),
		...(size === undefined ? {} : { size: Math.min(size as number, MAX_SIZE) }),
		...(speed === undefined ? {} : { speed: speed as number }),
		points: read,
		...(words === undefined ? {} : { text: words }),
	}
}

interface Pen {
	readonly at?: InkPoint
	/** Still on the board: the next command of this tool goes on from where it is. */
	readonly down?: boolean
	readonly color?: string
	readonly width?: number
}

interface Pens {
	readonly tools: ReadonlyMap<string, Pen>
	/** What is put behind hand text, while that is on: a color, or `system`. */
	readonly background?: string
}

const NO_PENS: Pens = { tools: new Map() }
const YELLOW = liveColor('yellow') as string
const ACCENT = liveColor('accent') as string

/** What one command puts on the board, and where it leaves the tools. */
function run(
	pens: Pens,
	command: InkCommand,
	picture: PictureSize,
): { readonly ops: readonly InkOp[]; readonly pens: Pens } | { readonly invalid: string } {
	const { tool, gesture } = command
	const pen = pens.tools.get(tool) ?? {}
	const path: InkPoint[] = []
	let at = pen.at
	for (const [x, y] of command.points) {
		if ((x.relative || y.relative) && !at) return { invalid: 'Start with an absolute point.' }
		const along = (offset: Offset, length: number, from: number) => {
			if (!offset.relative) return offset.value <= length ? offset.value / length : undefined
			return Math.min(1, Math.max(0, from + offset.value / length))
		}
		const nx = along(x, picture.width, at?.[0] ?? 0)
		const ny = along(y, picture.height, at?.[1] ?? 0)
		if (nx === undefined || ny === undefined)
			return { invalid: 'An absolute ink point must be inside the picture.' }
		at = [nx, ny]
		path.push(at)
	}
	const next = (state: Pen, background = pens.background): Pens => ({
		tools: new Map(pens.tools).set(tool, state),
		...(background ? { background } : {}),
	})
	if (tool === 'text1') {
		if (!at) return { invalid: 'Start with an absolute point.' }
		return {
			ops: [
				{
					kind: 'text',
					at,
					text: command.text as string,
					...(command.color ? { color: command.color } : {}),
					size: command.size ?? TEXT_SIZE,
					...(pens.background ? { background: pens.background } : {}),
				},
			],
			pens: next({ at }),
		}
	}
	if (gesture === 'on') return { ops: [], pens: next(pen, command.color ?? 'system') }
	if (gesture === 'off') return { ops: [], pens: { tools: pens.tools } }
	if (tool === 'bg' && gesture === 'down' && !pen.at && !path.length)
		return { invalid: 'Position the highlighter with move before down.' }
	// A highlighter that is up only moves. Every other stroke starts where the tool already is when it
	// was left down there.
	const down = pen.down === true || gesture === 'down'
	const draws = tool !== 'bg' || down
	const color = command.color ?? pen.color ?? (tool === 'bg' ? YELLOW : ACCENT)
	const width = command.size ?? pen.width ?? (tool === 'bg' || tool === 'eraser' ? WIDE : PEN_WIDTH)
	const from = down && pen.at ? [pen.at] : []
	// A highlighter just put down marks where it is, until it moves.
	const line = path.length ? [...from, ...path] : gesture === 'down' ? from : []
	const ops: InkOp[] =
		draws && line.length
			? [
					{
						kind: 'stroke',
						layer: tool === 'eraser' ? 'erase' : tool === 'bg' ? 'marker' : 'ink',
						color,
						width,
						speed: (command.speed ?? SPEED) * SPEED_FACTOR,
						points: line,
					},
				]
			: []
	const stays = tool === 'bg' ? down && gesture !== 'lift' : gesture === 'hold'
	return {
		ops,
		pens: next({
			...(at ? { at } : {}),
			...(stays ? { down: true, color, width } : {}),
		}),
	}
}

interface Stream {
	/** The tools as they were when the words began to arrive. */
	readonly from: Pens
	/** As far as it has been read. */
	readonly command: InkCommand
	/** The points of `command`, which grows as more are read. */
	readonly points: (readonly [Offset, Offset])[]
	/** Where the next points go on from. */
	readonly pens: Pens
	/** How much of the line is on the board. */
	drawn: number
	/** The finished command was refused: what arrived of it is still to be taken off. */
	refused?: true
}

const same = (a: InkCommand, b: InkCommand) =>
	a.tool === b.tool &&
	a.gesture === b.gesture &&
	a.color === b.color &&
	a.size === b.size &&
	a.speed === b.speed &&
	// What has already been drawn has to be how the finished command begins.
	a.points.every(([x, y], i) => {
		const other = b.points[i]
		return (
			!!other &&
			other[0].value === x.value &&
			other[0].relative === x.relative &&
			other[1].value === y.value &&
			other[1].relative === y.relative
		)
	}) &&
	(b.text ?? '').startsWith(a.text ?? '')

/** The line of a stroke from the last point already drawn. */
function rest(op: InkOp, drawn: number): InkOp | undefined {
	if (op.kind !== 'stroke') return op
	if (!drawn) return op
	if (op.points.length <= drawn) return
	return { ...op, points: op.points.slice(drawn - 1) }
}

/** The tools of one live session: where each is, and what of a command still arriving is drawn. */
export class LiveInk {
	private pens = NO_PENS
	private stream?: { readonly id: string } & Stream
	/** A command with a point that cannot be read. That stays so: it is read again only as a whole. */
	private unreadable?: string

	/** What to add to the board for a command as far as it has arrived. Only the points not yet read
	 * are read, so that a long stroke costs no more with each of them: the finished command is checked
	 * as a whole. */
	preview(id: string, given: Record<string, unknown>, picture: PictureSize): readonly InkOp[] {
		if (this.unreadable === id || (this.stream && this.stream.id !== id)) return []
		const stream = this.stream
		const points = Array.isArray(given.points) ? given.points : []
		// Hand text has one point, and its words are read again as they grow.
		const words = given.tool === 'text1'
		const read = stream && !words ? stream.points.length : 0
		// The finished command is refused over the most points, so nothing over it is drawn either.
		if (points.length > MAX_INK_POINTS || (read && points.length <= read)) return []
		const command = parseInk(read ? { ...given, points: points.slice(read) } : given)
		if ('invalid' in command) {
			// Only hand text can still become right as more of it comes.
			if (!words && points.length > read) this.unreadable = id
			return []
		}
		const from = stream?.from ?? this.pens
		const before = stream && !words ? stream.pens : from
		const result = run(before, command, picture)
		if ('invalid' in result) {
			// A point that cannot be placed stays so, whatever comes after it.
			if (points.length > read) this.unreadable = id
			return []
		}
		let drawn = stream?.drawn ?? 0
		let pens = before
		const ops: InkOp[] = []
		for (const op of result.ops) {
			if (op.kind === 'text') ops.push({ ...op, key: id, live: true })
			else if (op.kind === 'stroke') {
				ops.push({ ...op, draft: id })
				// A line that goes on begins with the point the last piece ended on.
				drawn += drawn ? op.points.length - 1 : op.points.length
			}
		}
		if (!words && command.points.length) {
			const pen = before.tools.get(command.tool)
			const at = result.pens.tools.get(command.tool)?.at
			const stroke = result.ops.find((op) => op.kind === 'stroke')
			pens = {
				...before,
				tools: new Map(before.tools).set(command.tool, {
					...pen,
					...(at ? { at } : {}),
					// Down until the finished command says otherwise.
					...(stroke ? { down: true, color: stroke.color, width: stroke.width } : {}),
				}),
			}
		}
		const all = stream && !words ? stream.points : []
		all.push(...command.points)
		this.stream = { id, from, command: { ...command, points: all }, points: all, pens, drawn }
		return ops
	}

	/** The finished command: what is still to add, and the tools move on. */
	commit(
		id: string,
		command: InkCommand,
		picture: PictureSize,
	): readonly InkOp[] | { readonly invalid: string } {
		const stream = this.stream?.id === id ? this.stream : undefined
		const result =
			stream && !same(stream.command, command)
				? { invalid: 'The finished ink differs from what was streamed.' }
				: run(stream?.from ?? this.pens, command, picture)
		if ('invalid' in result) {
			// What arrived stays known until `abandon` takes it off the board.
			if (stream) stream.refused = true
			return result
		}
		if (stream) this.stream = undefined
		this.pens = result.pens
		const drawn = stream?.drawn ?? 0
		return result.ops.flatMap((op) => {
			if (op.kind === 'text') return [{ ...op, key: id }]
			const left = rest(op, drawn)
			if (!left) return []
			return stream ? [{ ...left, finishes: id }] : [left]
		})
	}

	/** A command that was streaming is not coming: words not yet written go, and what it drew stays,
	 * unless the command was refused. */
	abandon(id: string, refused = false): readonly InkOp[] {
		if (this.stream?.id !== id) return []
		const words = this.stream.command.tool === 'text1'
		const none = refused || this.stream.refused === true
		// Where the tools are is no longer known to the model, unless it was told that nothing ran.
		if (!none) this.pens = NO_PENS
		this.stream = undefined
		return words || none ? [{ kind: 'drop', key: id }] : []
	}

	/** Every tool starts again, from nowhere. */
	reset(): void {
		this.stream = undefined
		this.pens = NO_PENS
	}
}
