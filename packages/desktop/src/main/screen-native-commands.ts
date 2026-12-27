import { type LiveDrawing, parseLiveDrawing } from './live-drawing.js'
import { type InkCommand, parseInk } from './live-ink.js'
import { typeable } from './live-typing.js'

/**
 * The keyboard, wheel and timing commands, read exactly as the live session sends them.
 * Nothing here sends input: it only says which key, which wheel distance or how long to wait,
 * and why a command cannot run.
 */

export type NativeModifier = 'command' | 'control' | 'option' | 'shift' | 'fn'
export type NativeButton = 'left' | 'right' | 'middle'

export type NativeCommand =
	| {
			readonly type: 'press'
			/** The name of the `key` action: `return`, `page_down`, `t`. */
			readonly key: string
			/** What the person would read: the name or character the command gave. */
			readonly label: string
			/** Added by the character itself, as shift for a capital letter. */
			readonly modifiers: readonly NativeModifier[]
			/** The voice model judged that this key would send, delete or pay: the person is asked first. */
			readonly confirm?: true
	  }
	/** Types text where the keyboard is. A line break is the Return key. */
	| { readonly type: 'type'; readonly text: string }
	/** Puts a key down until `release`: a modifier, or any other key but Escape. */
	| { readonly type: 'hold'; readonly modifier: NativeModifier; readonly label: string }
	| {
			readonly type: 'hold'
			readonly key: string
			readonly label: string
			/** As for a key press: asked first. */
			readonly confirm?: true
			/** Set by the host: the keys that were held when the person was asked. */
			readonly modifiers?: readonly NativeModifier[]
	  }
	| { readonly type: 'release' }
	| { readonly type: 'scroll'; readonly dy: number; readonly dx: number }
	/** A click where the last absolute move put the pointer. Repeated at the
	 * same place it becomes a double or triple click, as the helper counts it. */
	| {
			readonly type: 'click'
			readonly button: NativeButton
			/** As for a key: asked first. */
			readonly confirm?: true
			/** Set by the host: the keys that were held when the person was asked. */
			readonly modifiers?: readonly NativeModifier[]
	  }
	/** Places the live session's own pointer; the person's cursor does not move. The events layer
	 * reads the position. While a button is held it is dragged there. */
	| {
			readonly type: 'move'
			/** How long the move takes as a leg of a drag. Absent, the helper sets the pace. */
			readonly ms?: number
	  }
	/** Puts a button down where the pointer is and keeps it down: the moves
	 * after it drag it, and release lets it go. */
	| { readonly type: 'drag'; readonly button: NativeButton }
	/** The model ends the voice session. */
	| { readonly type: 'hangup' }
	/** The model's work is done; the session goes on. */
	| { readonly type: 'stop' }
	/** Turns the drawn pointer. Nothing here turns. */
	| { readonly type: 'angle'; readonly degrees: number }
	| { readonly type: 'hotkey'; readonly name: NativeHotkey }
	| { readonly type: 'sleep'; readonly ms: number }
	| { readonly type: 'wait'; readonly timestamp: number }
	/** Writes or draws on the screen, on the picture it came with. No input is sent. */
	| { readonly type: 'draw'; readonly drawing: LiveDrawing }
	/** Freehand ink: pen, highlighter, eraser or hand text. No input is sent. */
	| { readonly type: 'ink'; readonly ink: InkCommand }
	| { readonly type: 'clearDrawings' }

export type NativeParse = NativeCommand | { readonly invalid: string }

/** The longest sleep or wait a single command may ask for. */
/** A sleep or wait ends early when the reply is interrupted; this only bounds one that nothing ends. */
export const MAX_NATIVE_WAIT_MS = 120_000

/** The longest one leg of a live drag may take, in milliseconds. */
export const MAX_DRAG_LEG_MS = 5000
/** The longest a whole live drag may take, in milliseconds. */
export const MAX_DRAG_MS = 10_000
/** Where the button goes down, and the points it passes up to where it comes up. */
export const MAX_DRAG_POINTS = 32
/** The pace of a drag leg that names no time, in points per second, as the helper moves it. */
export const DRAG_POINTS_PER_SECOND = 5200

/**
 * When a drag reaches each of its points after the first, in milliseconds from its start, as the
 * helper times it: a leg with a time keeps it, and one without moves at DRAG_POINTS_PER_SECOND over
 * its length in screen points. Those are made faster together if the drag would last past
 * MAX_DRAG_MS. The helper's checks before the button goes down come on top.
 */
export function dragArrivals(
	points: readonly { readonly x: number; readonly y: number }[],
	durations: readonly number[],
): number[] {
	const paced = durations.map((_, i) => {
		const from = points[i]
		const to = points[i + 1]
		return from && to
			? (Math.hypot(to.x - from.x, to.y - from.y) * 1000) / DRAG_POINTS_PER_SECOND
			: 0
	})
	const timed = durations.reduce((sum, ms) => sum + ms, 0)
	const own = durations.reduce((sum, ms, i) => sum + (ms === 0 ? (paced[i] ?? 0) : 0), 0)
	const room = Math.max(MAX_DRAG_MS - timed, 0)
	const factor = own > room ? room / own : 1
	let at = 0
	return durations.map((ms, i) => {
		at += ms > 0 ? ms : (paced[i] ?? 0) * factor
		return at
	})
}

/** How long a move asks to take as a leg of a drag: its `ms`, whole milliseconds up to
 * MAX_DRAG_LEG_MS, or 0 without one, which leaves the pace to the helper. Undefined when `ms` is
 * there but unusable. Outside a drag the session's own pointer moves at once either way. */
export function moveMilliseconds(command: Record<string, unknown>): number | undefined {
	if (!Object.hasOwn(command, 'ms')) return 0
	const { ms } = command
	return typeof ms === 'number' && Number.isSafeInteger(ms) && ms >= 0 && ms <= MAX_DRAG_LEG_MS
		? ms + 0
		: undefined
}

const MODIFIERS: Readonly<Record<string, NativeModifier>> = {
	cmd: 'command',
	command: 'command',
	right_cmd: 'command',
	right_command: 'command',
	shift: 'shift',
	right_shift: 'shift',
	option: 'option',
	alt: 'option',
	right_option: 'option',
	right_alt: 'option',
	ctrl: 'control',
	control: 'control',
	right_ctrl: 'control',
	right_control: 'control',
	fn: 'fn',
}

/** The command names for keys that type nothing, mapped to the names of the `key` action. */
const NAMED: Readonly<Record<string, string>> = {
	enter: 'return',
	return: 'return',
	tab: 'tab',
	space: 'space',
	backspace: 'backspace',
	esc: 'escape',
	escape: 'escape',
	delete: 'forward_delete',
	home: 'home',
	end: 'end',
	pageup: 'page_up',
	page_up: 'page_up',
	pagedown: 'page_down',
	page_down: 'page_down',
	left: 'left',
	right: 'right',
	up: 'up',
	down: 'down',
	...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i + 1}`, `f${i + 1}`])),
	help: 'help',
}

/** Punctuation by name, as a command spells it. The helper finds its key on the person's layout. */
const PUNCTUATION: Readonly<Record<string, string>> = {
	equal: '=',
	minus: '-',
	left_bracket: '[',
	leftbracket: '[',
	bracketleft: '[',
	right_bracket: ']',
	rightbracket: ']',
	bracketright: ']',
	apostrophe: "'",
	quote: "'",
	semicolon: ';',
	backslash: '\\',
	comma: ',',
	slash: '/',
	period: '.',
	grave: '`',
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** One character the person's keyboard layout may type: one grapheme, its
 * case kept, no control or line separator. The helper finds the key and the shift or option it needs. */
function oneCharacter(value: string): string | undefined {
	const text = value.normalize('NFC')
	if (!text || text.length > 16 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) return
	let count = 0
	for (const _ of graphemes.segment(text)) if (++count > 1) return
	return text
}

const NATIVE_HOTKEYS = ['spotlight', 'space_left', 'space_right'] as const
type NativeHotkey = (typeof NATIVE_HOTKEYS)[number]

/** Only plain records, without inherited fields or accessors. */
function plain(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const proto = Object.getPrototypeOf(value)
	return proto === Object.prototype || proto === null
}

function exactly(value: Record<string, unknown>, ...keys: string[]): boolean {
	const own = Object.keys(value)
	return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
}

/** Commands that send input where the pointer or the caret already is. */
const SENDS_WHERE_IT_IS = new Set(
	['type', 'press', 'hold', 'click', 'drag', 'scroll', 'hotkey'].map((type) => `computer.${type}`),
)
/** Fields that would change which input goes out, or where. */
const AIMING = ['modifiers', 'app', 'at', 'x', 'y']

/** What the model is told of input refused for one of them. */
export const MISAIMED = 'Input takes no modifiers, app or place: hold a key or move there first.'

/** Whether a command says which keys go with it, or where it goes. */
export function aimsInput(command: Record<string, unknown>): boolean {
	return AIMING.some((key) => {
		const value = command[key]
		return value !== undefined && value !== null && !(Array.isArray(value) && !value.length)
	})
}

/** What the model is told of a question asked of something else than one key or one click. */
export const UNASKABLE =
	'Only computer.press, computer.click and a held key take "confirm", which is true or false.'

/** Whether input asks for the person's question in a way that would be dropped unsaid, so that it went
 * out without one. */
function unaskable(command: Record<string, unknown>): boolean {
	if (command.confirm === undefined || !SENDS_WHERE_IT_IS.has(command.type as string)) return false
	return (
		typeof command.confirm !== 'boolean' ||
		(command.confirm &&
			command.type !== 'computer.press' &&
			command.type !== 'computer.click' &&
			command.type !== 'computer.hold')
	)
}

/** Whether input asks for something it would not get: leaving the field out would send another key, as
 * Return without its Shift sends a message, or send it to another place. */
function misaimed(command: Record<string, unknown>): boolean {
	return SENDS_WHERE_IT_IS.has(command.type as string) && aimsInput(command)
}

/** The physical key of a modifier: a right-hand one, as its name says, is not its left-hand twin. */
export function modifierKey(modifier: NativeModifier, label: string): string {
	return label.startsWith('right_') ? `right_${modifier}` : modifier
}

/** A key the command names, as `{"key": "enter"}` or `{"character": "a"}`. */
function keyOf(
	command: Record<string, unknown>,
):
	| { key: string; label: string; modifiers: NativeModifier[] }
	| { modifier: NativeModifier; label: string }
	| { invalid: string } {
	const named = command.key
	const character = command.character
	// One of the two names the key: with both, it is not known which was meant.
	if (character === undefined && typeof named === 'string') {
		const raw = named.trim()
		if (!raw || raw.length > 32) return { invalid: 'The key name is empty or too long.' }
		// Only a name longer than one character is read without its case.
		const single = oneCharacter(raw)
		if (single) return { key: single, label: single, modifiers: [] }
		const name = raw.toLowerCase()
		const modifier = MODIFIERS[name]
		if (modifier) return { modifier, label: name }
		const key = NAMED[name] ?? PUNCTUATION[name]
		if (!key) return { invalid: `Key ${name} is unavailable. Use text for literal text.` }
		return { key, label: name, modifiers: [] }
	}
	if (named === undefined && typeof character === 'string') {
		if (character === ' ') return { key: 'space', label: character, modifiers: [] }
		const text = oneCharacter(character)
		if (!text) return { invalid: 'A character command needs exactly one character.' }
		return { key: text, label: text, modifiers: [] }
	}
	return { invalid: 'A key command needs one key or one character.' }
}

export function parseNativeCommand(given: unknown): NativeParse | undefined {
	if (!plain(given) || typeof given.type !== 'string') return
	// When a command is decoded, a field it does not know is ignored, and one that is null is left out.
	// Ours goes further for input: a field that says which key or where is not dropped unsaid.
	const command: Record<string, unknown> = Object.fromEntries(
		Object.entries(given).filter(([, value]) => value !== null),
	)
	if (misaimed(command)) return { invalid: MISAIMED }
	if (unaskable(command)) return { invalid: UNASKABLE }
	const confirm = command.confirm === true ? { confirm: true as const } : {}
	const drawing = parseLiveDrawing(command)
	if (drawing) return 'invalid' in drawing ? drawing : { type: 'draw', drawing }
	if (command.type === 'computer.ink') {
		const ink = parseInk(command)
		return 'invalid' in ink ? ink : { type: 'ink', ink }
	}
	switch (command.type) {
		case 'computer.annotations.clear':
			// The one command whose fields are counted.
			return exactly(given, 'type')
				? { type: 'clearDrawings' }
				: { invalid: 'Clear takes no fields.' }
		case 'computer.type': {
			const { text } = command
			if (typeof text !== 'string' || !text) return { invalid: 'Typing needs text.' }
			if (!typeable(text)) return { invalid: 'Text cannot hold control characters.' }
			return { type: 'type', text }
		}
		case 'computer.press': {
			const key = keyOf(command)
			if ('invalid' in key) return key
			// A modifier on its own is tapped.
			if ('modifier' in key)
				return {
					type: 'press',
					key: modifierKey(key.modifier, key.label),
					label: key.label,
					modifiers: [],
					...confirm,
				}
			return { type: 'press', ...key, ...confirm }
		}
		case 'computer.hold': {
			const key = keyOf(command)
			if ('invalid' in key) return key
			if ('modifier' in key)
				// A modifier alone sends nothing: a mark on it would be dropped unsaid.
				return command.confirm === true ? { invalid: UNASKABLE } : { type: 'hold', ...key }
			// Escape stops the session, so it is never held.
			return key.key === 'escape'
				? { invalid: 'Escape cannot be held. Use press escape.' }
				: { type: 'hold', key: key.key, label: key.label, ...confirm }
		}
		case 'computer.release':
			return { type: 'release' }
		case 'computer.move': {
			// Where it goes is read by the events layer, on the picture it was measured on.
			const ms = moveMilliseconds(command)
			if (ms === undefined)
				return { invalid: `A timed move takes whole milliseconds, 0 to ${MAX_DRAG_LEG_MS}.` }
			return ms ? { type: 'move', ms } : { type: 'move' }
		}
		case 'computer.drag':
			return command.button === 'left' || command.button === 'right' || command.button === 'middle'
				? { type: 'drag', button: command.button }
				: { invalid: 'A drag takes one button: left, right or middle.' }
		case 'computer.angle': {
			const { degrees } = command
			return typeof degrees === 'number' && Number.isFinite(degrees)
				? { type: 'angle', degrees }
				: { invalid: 'An angle takes a number of degrees.' }
		}
		case 'computer.hangup':
			return { type: 'hangup' }
		case 'computer.stop':
			return { type: 'stop' }
		case 'computer.click':
			return command.button === 'left' || command.button === 'right' || command.button === 'middle'
				? { type: 'click', button: command.button, ...confirm }
				: { invalid: 'A click takes one button: left, right or middle.' }
		case 'computer.scroll': {
			// The horizontal distance may be left out and is then zero.
			const { dy } = command
			const dx = Object.hasOwn(command, 'dx') ? command.dx : 0
			if (
				!Number.isSafeInteger(dy) ||
				!Number.isSafeInteger(dx) ||
				Math.abs(dy as number) > 10_000 ||
				Math.abs(dx as number) > 10_000
			)
				return { invalid: 'Use scroll with integer pixels dy and dx.' }
			if (dy === 0 && dx === 0) return { invalid: 'A scroll needs a distance.' }
			return { type: 'scroll', dy: dy as number, dx: dx as number }
		}
		case 'computer.hotkey': {
			const name = NATIVE_HOTKEYS.find((known) => known === command.name)
			if (!name) return { invalid: 'Unsupported hotkey.' }
			return { type: 'hotkey', name }
		}
		case 'computer.sleep': {
			const { ms } = command
			if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0)
				return { invalid: 'A sleep takes a whole number of milliseconds, zero or more.' }
			if (ms > MAX_NATIVE_WAIT_MS) return { invalid: 'The sleep is too long.' }
			return { type: 'sleep', ms }
		}
		case 'computer.wait': {
			const { timestamp } = command
			if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < 0)
				return { invalid: 'Invalid wait timestamp.' }
			return { type: 'wait', timestamp }
		}
	}
}

/**
 * The keys a live session holds, by the names it used. With Full access the helper has each one really
 * down and lets it go on its own when this session stops renewing it; this is what the session knows of
 * it. Without it, a modifier is only applied to later input and nothing goes out for the hold itself.
 */
export class NativeKeyboard {
	private readonly held = new Map<
		string,
		{ readonly key: string; readonly modifier?: NativeModifier }
	>()

	hold(label: string, modifier: NativeModifier | undefined, key: string = modifier ?? label): void {
		this.held.set(label, { key, ...(modifier ? { modifier } : {}) })
	}

	/** False when nothing was held. */
	release(): boolean {
		const any = this.held.size > 0
		this.held.clear()
		return any
	}

	holding(key: string): boolean {
		return this.held.has(key) || [...this.held.values()].some((held) => held.key === key)
	}

	modifiers(extra: readonly NativeModifier[] = []): NativeModifier[] {
		const order: NativeModifier[] = ['command', 'control', 'option', 'shift', 'fn']
		const wanted = new Set([...[...this.held.values()].map((held) => held.modifier), ...extra])
		return order.filter((modifier) => wanted.has(modifier))
	}

	/** The held modifiers by the names the session used, for `held_modifiers`. */
	names(): string[] {
		return [...this.held].flatMap(([label, held]) => (held.modifier ? [label] : []))
	}

	get empty(): boolean {
		return this.held.size === 0
	}
}
