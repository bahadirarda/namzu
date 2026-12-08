/**
 * What a text box is, what it shows when it is empty, and how text is put into
 * one when the control's own value call did not take it. Pure: no driver, no
 * screen.
 */

import type { UiActResult } from '@namzu/sdk'

/** Roles of a control that takes typed text (UIA control types the driver reports). */
const TEXT_ROLES = /^(Edit|Document|TextBox|RichEdit)$/i

/** A field that holds a secret: nothing is typed into it as a fallback. */
const SECRET_FIELD =
	/pass(word|code|phrase)|\bpin\b|\bsecret\b|\bcvv\b|\bcvc\b|\botp\b|şifre|parola|passwort|mot de passe|contraseña/i

/** From this many characters a text is pasted, when the clipboard can be used and put back. */
export const PASTE_FROM = 400

export function isTextRole(role: string): boolean {
	return TEXT_ROLES.test(role)
}

/** True for a field named like one that holds a password or a code. */
export function isSecretField(facts: {
	readonly name: string
	readonly automationId?: string
}): boolean {
	return SECRET_FIELD.test(`${facts.name} ${facts.automationId ?? ''}`)
}

/**
 * A text box whose "value" is only the hint it shows while empty. Rich and
 * web composers keep the hint as a child element, so the accessibility tree
 * reads it as the content, usually with a trailing line break ("Type a
 * message\n"). A real single-line value with a trailing break is rare enough
 * that marking it is the lesser mistake.
 */
export function looksLikeHint(facts: {
	readonly role: string
	readonly name: string
	readonly value?: string
}): boolean {
	const value = facts.value
	if (value === undefined || !isTextRole(facts.role)) return false
	const shown = value.trim()
	if (shown.length === 0) return false
	if (shown === facts.name.trim()) return true
	// A document may legitimately hold one line and a final break: only a single-line box is read so.
	return /^edit$/i.test(facts.role) && /\n\s*$/.test(value) && !/\n/.test(shown)
}

/** The lines of a text, split on any line break. A trailing break makes a trailing empty line. */
export function linesOf(text: string): string[] {
	return text.split(/\r\n|\r|\n/)
}

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * A fill by keys, judged by what a fresh read of the field shows. Whitespace
 * is compared collapsed: a box turns a line break into its own separator.
 */
export function judgeTyped(
	facts: {
		readonly role: string
		readonly name: string
		readonly value?: string
	},
	expected: string,
	after: { readonly value?: string } | undefined,
	how: string,
): UiActResult {
	if (!after)
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail: `${how} The field could not be read back (the window may have changed). Look at the window before typing again.`,
		}
	if (after.value === undefined)
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail: `${how} This control does not report its value, so the text could not be checked. Look at the window.`,
		}
	const observed = squash(after.value)
	const wanted = squash(expected)
	const shown = { expected: wanted.slice(0, 200), observed: observed.slice(0, 200) }
	if (wanted.length === 0) {
		const empty = observed.length === 0 || looksLikeHint({ ...facts, value: after.value })
		return empty
			? {
					ok: true,
					delivery: 'delivered_verified',
					retrySafety: 'safe',
					readBack: shown,
					detail: `${how} The field is empty.`,
				}
			: {
					ok: true,
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
					readBack: shown,
					detail: `${how} The field still holds text. Look at the window.`,
				}
	}
	if (observed === wanted || observed.includes(wanted))
		return {
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'safe',
			readBack: shown,
			detail: how,
		}
	if (looksLikeHint({ ...facts, value: after.value }))
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			readBack: shown,
			detail: `${how} The field still shows only its hint, so the text may have gone elsewhere. Look at the window before typing again.`,
		}
	return {
		ok: true,
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		readBack: shown,
		detail: `${how} The field now holds different text than was sent; the box may have reformatted it. Look at the window before typing again.`,
	}
}

/** A box's value after a send reads as the text that was sent (collapsed whitespace), and not as its hint. */
export function showsText(
	facts: { readonly role: string; readonly name: string },
	value: string | undefined,
	text: string,
): boolean {
	if (value === undefined || looksLikeHint({ ...facts, value })) return false
	const wanted = squash(text)
	return wanted.length > 0 && squash(value).includes(wanted)
}

/** A box still holds what it held before (or nothing, or only its hint): a send that did not arrive. */
export function typedNothing(now: string | undefined, before: string | undefined): boolean {
	const shown = squash(now ?? '')
	return shown.length === 0 || shown === squash(before ?? '')
}

/** Two window handles ("0x2a" or a decimal) name the same window. */
export function sameWindow(a: string, b: string): boolean {
	const x = Number(a)
	const y = Number(b)
	return Number.isNaN(x) || Number.isNaN(y) ? a === b : x === y
}
