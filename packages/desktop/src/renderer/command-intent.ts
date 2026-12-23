/**
 * Whether the "/name" a text box starts with was written by the person, which is what lets it run
 * as a command. It becomes theirs only when they type it or pick it, and an edit past the name
 * leaves it as it was. Pasted, dropped, recalled and suggested words are text.
 */
import { useRef } from 'react'
import { commandHead } from '../shared/composed-message.js'

/**
 * How a box changed: picked from the "/" list, or edited from `start` on. `unplaced` says the change
 * may have begun before `start`.
 */
export type DraftEdit =
	| 'picked'
	| { kind: 'typed' | 'removed' | 'other'; start: number; unplaced?: true }

/** A whole new text put in the box by the app: a recalled message, a suggestion, a starter. */
export const REPLACED: DraftEdit = { kind: 'other', start: 0 }

/**
 * `armed` says whether the name in `before` was the person's. No `edit` is a change the app made
 * around their words, such as a quote or a named file added after them.
 */
export function keepsCommand(
	armed: boolean,
	before: string,
	after: string,
	edit?: DraftEdit,
): boolean {
	const head = commandHead(after)
	if (!head) return false
	if (edit === 'picked') return true
	const was = commandHead(before)
	if (head === was && (!edit || edit.start >= was.length)) return armed
	if (!edit) return false
	// Typed into the name: theirs, unless the box already held a name that was not.
	if (edit.kind === 'typed') return armed || !was
	// Shortening their own name keeps it; removing what stood in front of another one does not.
	return (
		edit.kind === 'removed' &&
		armed &&
		was !== undefined &&
		edit.start + before.length - after.length <= was.length
	)
}

/** Reads each edit of one textarea: `mark` where the selection is, `read` the change. */
export function useDraftEdits() {
	const from = useRef(0)
	const mark = (box: HTMLTextAreaElement) => {
		from.current = box.selectionStart
	}
	const read = (box: HTMLTextAreaElement, native: Event): DraftEdit => {
		const type = (native as InputEvent).inputType ?? ''
		const start = Math.min(from.current, box.selectionStart)
		mark(box)
		return {
			kind: /^(insertFrom|history)/.test(type)
				? 'other'
				: type.startsWith('delete')
					? 'removed'
					: 'typed',
			start,
			// An undo or a drop can change text away from where the caret was.
			...(/^(history|insertFromDrop)/.test(type) ? { unplaced: true as const } : {}),
		}
	}
	return { mark, read }
}
