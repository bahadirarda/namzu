/**
 * the live service's keyboard, wheel and timing commands, read exactly as the live session sends them.
 * Nothing here sends input: it only says which key, which wheel distance or how long to wait,
 * and why a command cannot run.
 */

export type NativeModifier = 'command' | 'control' | 'option' | 'shift'

export type NativeCommand =
	| {
			readonly type: 'press'
			/** The name of the `key` action: `return`, `page_down`, `t`. */
			readonly key: string
			/** What the person would read: the name or character the command gave. */
			readonly label: string
			/** Added by the character itself, as shift for a capital letter. */
			readonly modifiers: readonly NativeModifier[]
	  }
	| { readonly type: 'hold'; readonly modifier: NativeModifier; readonly label: string }
	| { readonly type: 'release' }
	| { readonly type: 'scroll'; readonly dy: number; readonly dx: number }
	/** A left click where the last absolute move put the pointer sends one. */
	| { readonly type: 'click' }
	/** Places the live session's own pointer; the person's cursor does not move. The events layer
	 * reads the position, so here it is only answered. */
	| { readonly type: 'move' }
	/** The model ends the voice session. */
	| { readonly type: 'hangup' }
	| { readonly type: 'hotkey'; readonly name: string }
	| { readonly type: 'sleep'; readonly ms: number }
	| { readonly type: 'wait'; readonly timestamp: number }

export type NativeParse = NativeCommand | { readonly invalid: string }

/** The longest sleep or wait a single command may ask for. */
/** A sleep or wait ends early when the reply is interrupted; this only bounds one that nothing ends. */
export const MAX_NATIVE_WAIT_MS = 120_000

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
}

/** the live service's names for keys that type nothing, mapped to the names of the `key` action. */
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
	...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, `f${i + 1}`])),
}

/** Punctuation by name spells it, and the character it is on a US layout. */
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

/** Characters with a key of their own on a US layout. */
const PLAIN_CHARACTERS = /^[a-z0-9=\-[\]';\\,./`]$/u

const LIVE_HOTKEYS = new Set(['spotlight', 'space_left', 'space_right'])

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

/** A key the command names, as `{"key": "enter"}` or `{"character": "a"}`. */
function keyOf(
	command: Record<string, unknown>,
):
	| { key: string; label: string; modifiers: NativeModifier[] }
	| { modifier: NativeModifier; label: string }
	| { invalid: string } {
	const named = command.key
	const character = command.character
	if (exactly(command, 'type', 'key') && typeof named === 'string') {
		const name = named.trim().toLowerCase()
		if (!name || name.length > 32) return { invalid: 'The key name is empty or too long.' }
		const modifier = MODIFIERS[name]
		if (modifier) return { modifier, label: name }
		if (name === 'fn') return { invalid: 'The fn key is unavailable. Use another key.' }
		const key = NAMED[name] ?? PUNCTUATION[name] ?? (PLAIN_CHARACTERS.test(name) ? name : undefined)
		if (!key) return { invalid: `Key ${name} is unavailable. Use text for literal text.` }
		return { key, label: name, modifiers: [] }
	}
	if (exactly(command, 'type', 'character') && typeof character === 'string') {
		const text = character.normalize('NFC')
		if ([...text].length !== 1)
			return { invalid: 'A character command needs exactly one character.' }
		if (text === ' ') return { key: 'space', label: text, modifiers: [] }
		if (PLAIN_CHARACTERS.test(text)) return { key: text, label: text, modifiers: [] }
		if (/^[A-Z]$/u.test(text)) return { key: text.toLowerCase(), label: text, modifiers: ['shift'] }
		return {
			invalid: `Key ${text} is unavailable in the current keyboard layout. Use text for literal text.`,
		}
	}
	return { invalid: 'A key command needs one key or one character.' }
}

export function parseNativeCommand(command: unknown): NativeParse | undefined {
	if (!plain(command) || typeof command.type !== 'string') return
	switch (command.type) {
		case 'computer.press': {
			const key = keyOf(command)
			if ('invalid' in key) return key
			if ('modifier' in key)
				return { invalid: `Use hold ${key.label}, then press the key, then release.` }
			return { type: 'press', ...key }
		}
		case 'computer.hold': {
			const key = keyOf(command)
			if ('invalid' in key) return key
			if (!('modifier' in key))
				return { invalid: `Only a modifier key can be held. Use press ${key.label}.` }
			return { type: 'hold', ...key }
		}
		case 'computer.release':
			return exactly(command, 'type')
				? { type: 'release' }
				: { invalid: 'Release takes no fields.' }
		case 'computer.move':
			return { type: 'move' }
		case 'computer.hangup':
			return exactly(command, 'type') ? { type: 'hangup' } : { invalid: 'Hangup takes no fields.' }
		case 'computer.click':
			return exactly(command, 'type', 'button') && command.button === 'left'
				? { type: 'click' }
				: { invalid: 'Only a left click is available here. Send the request as a task.' }
		case 'computer.scroll': {
			// As in the live session, the horizontal distance may be left out and is then zero.
			const { dy } = command
			const dx = Object.hasOwn(command, 'dx') ? command.dx : 0
			if (
				!(exactly(command, 'type', 'dy', 'dx') || exactly(command, 'type', 'dy')) ||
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
			const { name } = command
			if (
				!exactly(command, 'type', 'name') ||
				typeof name !== 'string' ||
				!LIVE_HOTKEYS.has(name)
			)
				return { invalid: 'Unsupported the live session hotkey.' }
			return { type: 'hotkey', name }
		}
		case 'computer.sleep': {
			const { ms } = command
			if (
				!exactly(command, 'type', 'ms') ||
				typeof ms !== 'number' ||
				!Number.isFinite(ms) ||
				ms < 0
			)
				return { invalid: 'A sleep takes a whole number of milliseconds, zero or more.' }
			if (ms > MAX_NATIVE_WAIT_MS) return { invalid: 'The sleep is too long.' }
			return { type: 'sleep', ms }
		}
		case 'computer.wait': {
			const { timestamp } = command
			if (
				!exactly(command, 'type', 'timestamp') ||
				typeof timestamp !== 'number' ||
				!Number.isFinite(timestamp) ||
				timestamp < 0
			)
				return { invalid: 'Invalid the live session wait timestamp.' }
			return { type: 'wait', timestamp }
		}
	}
}

/**
 * The modifier keys a live session holds. They are applied to each key and wheel input until it
 * sends release, so nothing is ever left down in an app: no event goes out for a hold itself.
 */
export class NativeKeyboard {
	private readonly held = new Map<string, NativeModifier>()

	hold(label: string, modifier: NativeModifier): void {
		this.held.set(label, modifier)
	}

	/** False when nothing was held. */
	release(): boolean {
		const any = this.held.size > 0
		this.held.clear()
		return any
	}

	holding(key: string): boolean {
		return this.held.has(key) || [...this.held.values()].includes(key as NativeModifier)
	}

	modifiers(extra: readonly NativeModifier[] = []): NativeModifier[] {
		const order: NativeModifier[] = ['command', 'control', 'option', 'shift']
		const wanted = new Set([...this.held.values(), ...extra])
		return order.filter((modifier) => wanted.has(modifier))
	}

	/** By the names the session used, for `held_modifiers`. */
	names(): string[] {
		return [...this.held.keys()]
	}

	get empty(): boolean {
		return this.held.size === 0
	}
}
