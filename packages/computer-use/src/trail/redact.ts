import type { ComputerUseAction, UiElementAction, WindowInputAction } from '@namzu/sdk'

const MAX_TEXT = 120

const MODIFIER = /^(?:ctrl|control|alt|option|cmd|command|win|meta|super)$/i
const SHIFT = /^shift$/i
/** A key that is a name, not a character: pressing it types nothing a person chose to say. */
const NAMED_KEY =
	/^(?:enter|return|tab|escape|esc|backspace|delete|del|space|up|down|left|right|home|end|pageup|pagedown|insert|f\d{1,2})$/i

function count(n: number): string {
	return `${n} character${n === 1 ? '' : 's'}`
}

/**
 * Words for a key press. A named key (`Enter`) or a chord with a real modifier (`ctrl+s`) is kept;
 * a lone character, or one with only Shift (a capital letter someone typed), is a count.
 */
export function describeKeys(keys: string): string {
	const trimmed = keys.trim()
	const parts = trimmed.split('+')
	const key = parts[parts.length - 1] ?? ''
	const mods = parts.slice(0, -1)
	const modsOk = mods.every((m) => MODIFIER.test(m) || SHIFT.test(m))
	const hasRealModifier = mods.some((m) => MODIFIER.test(m))
	const keyOk = NAMED_KEY.test(key) || (hasRealModifier && /^[a-z0-9]$/i.test(key))
	if (trimmed !== '' && modsOk && keyOk) return `pressed ${trimmed}`
	return `pressed ${count(trimmed.length)}`
}

export function describeAction(action: ComputerUseAction | WindowInputAction): string {
	switch (action.type) {
		case 'screenshot':
			return 'looked at the screen'
		case 'cursor_position':
			return 'read the pointer position'
		case 'mouse_move':
			return 'moved the pointer'
		case 'mouse_click': {
			const base = action.button === 'right' ? 'right-clicked' : 'clicked'
			return action.count === 2 ? `double-${base}` : action.count === 3 ? `triple-${base}` : base
		}
		case 'mouse_drag':
			return 'dragged'
		case 'scroll':
			return `scrolled ${action.direction}`
		case 'type_text':
			return `typed ${count(action.text.length)}`
		case 'key':
			return describeKeys(action.keys)
	}
}

export function describeControlAction(action: UiElementAction, value?: string): string {
	switch (action) {
		case 'invoke':
			return 'pressed a control'
		case 'focus':
			return 'moved focus to a control'
		case 'set_value':
			return `set a field (${count(value?.length ?? 0)})`
		case 'toggle':
			return 'switched a control'
		case 'select':
			return 'selected an item'
		case 'expand':
			return 'opened a control'
		case 'collapse':
			return 'closed a control'
		case 'scroll_into_view':
			return 'scrolled a control into view'
	}
}

/** A window title or name with every address cut to its host, and a length cap. */
export function plainTitle(title: string): string {
	const cut = title.replace(/\b[a-z][a-z0-9+.-]*:\/\/([^\s/?#]+)[^\s]*/gi, (_all, host: string) => {
		const at = host.lastIndexOf('@')
		return at >= 0 ? host.slice(at + 1) : host
	})
	const clean = cut.replace(/\s+/g, ' ').trim()
	return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT - 1)}…` : clean
}

export const SECRET_FIELD_NAME = 'a secret field'

/**
 * A control's name for a row. A field that holds a secret is named only as a secret field: one the
 * system marks, whatever it is called, or one whose role or name says so.
 */
export function plainControlName(name: string, role = '', states: readonly string[] = []): string {
	return states.some((state) => /^(?:password|protected|secure)$/i.test(state)) ||
		/password|secure|passcode|\bpin\b/i.test(`${role} ${name}`)
		? SECRET_FIELD_NAME
		: plainTitle(name)
}
