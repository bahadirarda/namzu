/**
 * No key and no press goes into a password field: only the person types there. A field is known by
 * its system's own mark, never by a word in its name. Each adapter says how that mark is read; what
 * is done with the answer is here, for all of them.
 */
import type {
	ActionDelivery,
	ActionRetrySafety,
	ComputerUseAction,
	Point,
	WindowInputAction,
} from '@namzu/sdk'
import { currentCallSignal } from './util/call-scope.js'

export const PASSWORD_NOT_PRESSED =
	'Nothing was pressed: this is a password field, and only the person types there. Ask them to do this step.'
export const PASSWORD_NOT_TYPED =
	'Nothing was typed: a password field has the keyboard, and only the person types there. Ask them to do this step.'
export const PASSWORD_CUT_SHORT =
	'Part of the text was typed and the rest was not: a password field took the keyboard, and only the person types there. Ask them to do this step.'
const UNREAD_NOT_PRESSED =
	'Nothing was pressed: it could not be read whether this is a password field, where only the person types. Look again, or ask them to do this step.'
const UNREAD_NOT_TYPED =
	'Nothing was typed: it could not be read whether a password field has the keyboard, where only the person types. Look again, or ask them to do this step.'
const UNREAD_CUT_SHORT =
	'Part of the text was typed and the rest was not: it could no longer be read whether a password field has the keyboard, where only the person types. Look at the screen before going on.'

/** What the system's mark says of where a key or a press would go. */
export type SecureAnswer = 'password' | 'unread' | 'other'

/** One control of a read, as far as the keyboard is concerned. */
export interface FieldMark {
	readonly focused: boolean
	readonly secure: boolean
	readonly showing: boolean
}

/**
 * Whether the keys would go to a password field, from the controls of the window they go to. The
 * control that has the keyboard answers for itself. Where the read shows none, a password field on
 * show, or a read that was cut short, leaves it unknown.
 */
export function keyboardAnswer(fields: readonly FieldMark[], complete: boolean): SecureAnswer {
	const focused = fields.filter((field) => field.focused)
	if (focused.some((field) => field.secure)) return 'password'
	if (focused.length > 0) return 'other'
	if (!complete || fields.some((field) => field.secure && field.showing)) return 'unread'
	return 'other'
}

const MODIFIER = /^(?:ctrl|control|alt|option|shift|meta|cmd|command|super|win|windows|fn)$/i
const MOVES_ABOUT =
	/^(?:esc(?:ape)?|home|end|page[ _-]?(?:up|down)|(?:arrow[ _-]?)?(?:up|down|left|right))$/i

/**
 * A key that writes nothing wherever it lands: a modifier alone, Tab with or without Shift, and
 * Escape and the keys that move about when nothing is held with them.
 */
export function writesNothing(keys: string): boolean {
	const parts = keys.split('+').map((part) => part.trim())
	if (parts.every((part) => MODIFIER.test(part))) return true
	const main = parts[parts.length - 1] as string
	const held = parts.slice(0, -1)
	if (/^tab$/i.test(main)) return held.every((part) => /^shift$/i.test(part))
	return held.length === 0 && MOVES_ABOUT.test(main)
}

/** How an adapter reads its system's mark. Points are the ones its desktop is addressed by. */
export interface SecureCheck {
	keyboard(): Promise<SecureAnswer>
	at(point: Point): Promise<SecureAnswer>
}

/** What is answered in place of an input that was not sent, or not sent to its end. */
export interface Withheld {
	readonly delivery: ActionDelivery
	readonly retrySafety: ActionRetrySafety
	readonly detail: string
	readonly interrupted?: true
}

const notSent = (detail: string): Withheld => ({
	delivery: 'not_delivered',
	retrySafety: 'safe',
	detail,
})

const cutShort = (detail: string): Withheld => ({
	delivery: 'delivered_unverified',
	retrySafety: 'unsafe',
	detail,
	interrupted: true,
})

/** One run of text up to and with the Tab or line end that can move the keyboard. */
const PARTS = /[^\t\r\n]*(?:\r\n|[\t\r\n])|[^\t\r\n]+/g

type Action = ComputerUseAction | WindowInputAction

/**
 * Sends `action` unless it is a press or a key that would go into a password field. Text with a Tab
 * or a new line in it is sent in parts, and the keyboard is read again before each, since either can
 * take it to a password field.
 */
export async function sendUnlessSecure<A extends Action, R>(
	action: A,
	check: SecureCheck,
	send: (action: A) => Promise<R>,
	withheld: (held: Withheld) => R,
): Promise<R> {
	if (action.type === 'mouse_click' || action.type === 'mouse_drag') {
		for (const point of action.type === 'mouse_click' ? [action.at] : [action.from, action.to]) {
			const answer = await check.at(point)
			if (answer !== 'other')
				return withheld(notSent(answer === 'password' ? PASSWORD_NOT_PRESSED : UNREAD_NOT_PRESSED))
		}
		return send(action)
	}
	if (action.type === 'key') {
		if (writesNothing(action.keys)) return send(action)
		const answer = await check.keyboard()
		if (answer === 'other') return send(action)
		return withheld(notSent(answer === 'password' ? PASSWORD_NOT_TYPED : UNREAD_NOT_TYPED))
	}
	if (action.type !== 'type_text' || action.text.length === 0) return send(action)
	const parts = action.text.match(PARTS) ?? [action.text]
	let result: R | undefined
	for (const [index, text] of parts.entries()) {
		const answer = await check.keyboard()
		if (answer !== 'other') {
			const password = answer === 'password'
			return withheld(
				index === 0
					? notSent(password ? PASSWORD_NOT_TYPED : UNREAD_NOT_TYPED)
					: cutShort(password ? PASSWORD_CUT_SHORT : UNREAD_CUT_SHORT),
			)
		}
		const part = parts.length === 1 ? action : ({ ...action, text } as A)
		try {
			result = await send(part)
		} catch (error) {
			// An error after text has gone would read as "nothing was typed" and be typed again.
			if (index === 0 || currentCallSignal()?.aborted) throw error
			return withheld(
				cutShort(
					`Part of the text was typed and the rest was not: ${error instanceof Error ? error.message : String(error)}`,
				),
			)
		}
		const sent = result as { delivery?: ActionDelivery; detail?: string; interrupted?: true }
		if (sent === undefined || sent.interrupted) break
		if (sent.delivery === 'not_delivered') {
			if (index === 0) break
			return withheld(
				cutShort(
					['Part of the text was typed and the rest was not.', sent.detail]
						.filter(Boolean)
						.join(' '),
				),
			)
		}
	}
	return result as R
}
