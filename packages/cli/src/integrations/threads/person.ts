/**
 * How a thread is told that words come from the person and not from the project chat, and how a
 * screen takes those words back out of the framing to show them as the person's own.
 */

/** Before a message the person typed while the thread's conversation was open. */
export const PERSON_TYPED =
	'A message from the person, typed while they watch your conversation. It is from the person, not from another session in your team:\n\n'

/** Before the person's words in the text a closed thread carries on with. */
export const PERSON_WRITES =
	'The person now writes to you. It is from the person, not from another session in your team:\n\n'

export const HAD_FINISHED = 'You had finished this piece of work.'
export const WAS_CUT_OFF =
	'You were cut off before you finished. Look at what is already done in the files before you redo anything.'

/** A typed message without its framing; any other text as it is. */
export function typedWords(text: string): string {
	return text.startsWith(PERSON_TYPED) ? text.slice(PERSON_TYPED.length) : text
}

/**
 * A thread's task when the person's words carried it on: the task it had, and the words. Undefined
 * for any other task.
 */
export function carriedWords(task: string): { task: string; words: string } | undefined {
	const at = task.lastIndexOf(PERSON_WRITES)
	if (at < 0) return undefined
	const words = task.slice(at + PERSON_WRITES.length).trim()
	const lead = Math.max(task.lastIndexOf(HAD_FINISHED, at), task.lastIndexOf(WAS_CUT_OFF, at))
	const before = task.slice(0, lead < 0 ? at : lead).trim()
	return words && before ? { task: before, words } : undefined
}
