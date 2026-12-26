/**
 * The text field of a remembered command rule, on the permission card. The app owns the keys
 * and the text; this is what a key does to them. Pure.
 */

import type { Key } from 'ink'

import { nextBoundary, previousBoundary, previousWordBoundary } from './TextPrompt.js'

/** What is written in the field, and where the cursor stands in it. */
export interface RuleDraft {
	readonly value: string
	readonly cursor: number
}

/** The field after a key, or `null` for a key that changes nothing in it. */
export function editRuleDraft(draft: RuleDraft, input: string, key: Key): RuleDraft | null {
	const { value, cursor } = draft
	const cut = (from: number, to: number): RuleDraft => ({
		value: value.slice(0, from) + value.slice(to),
		cursor: from,
	})
	if (key.backspace) return cut(previousBoundary(value, cursor), cursor)
	if (key.delete || (key.ctrl && input === 'd')) return cut(cursor, nextBoundary(value, cursor))
	if (key.ctrl && input === 'w') return cut(previousWordBoundary(value, cursor), cursor)
	if (key.ctrl && input === 'u') return cut(0, cursor)
	if (key.leftArrow || (key.ctrl && input === 'b'))
		return { value, cursor: previousBoundary(value, cursor) }
	if (key.rightArrow || (key.ctrl && input === 'f'))
		return { value, cursor: nextBoundary(value, cursor) }
	if (key.ctrl && input === 'a') return { value, cursor: 0 }
	if (key.ctrl && input === 'e') return { value, cursor: value.length }
	if (key.ctrl || key.meta) return null
	// A rule is one line; control bytes of a paste are not part of it.
	// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the bytes being dropped
	const typed = input.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
	if (typed === '') return null
	return {
		value: value.slice(0, cursor) + typed + value.slice(cursor),
		cursor: cursor + typed.length,
	}
}
