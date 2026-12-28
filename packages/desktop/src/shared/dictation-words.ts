/**
 * The names and words a person wants spelled their way. They are only ever handed to the clean-up
 * of dictated text, beside the words that were said.
 */

export const DICTATION_WORDS_MAX = 200
export const DICTATION_WORD_MAX = 60

/** The commas of the scripts that have one, so that several words can be typed at once. */
const SEPARATOR = /[,\uFF0C\u3001\u060C]/u

/** A word as it is kept: no control character, no quotes around it, no longer than a word gets. */
function kept(word: string): string {
	const plain = word
		.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
		.trim()
		.replace(/^["\u201C]([^"\u201C\u201D]*)["\u201D]$/u, '$1')
	// Never half a character at the end of a word that was cut.
	const cut = plain.slice(0, DICTATION_WORD_MAX).replace(/[\uD800-\uDBFF]$/, '')
	return cut.trim()
}

export function isDictationWords(value: unknown): value is readonly string[] {
	return (
		Array.isArray(value) &&
		value.length <= DICTATION_WORDS_MAX &&
		value.every(
			(word) =>
				typeof word === 'string' &&
				word.trim().length > 0 &&
				word.length <= DICTATION_WORD_MAX &&
				!/[\p{Cc}\u2028\u2029]/u.test(word),
		)
	)
}

/** The list with what was typed added to it; what no longer fits is left in the box. */
export function addedWords(
	entry: string,
	words: readonly string[],
): { words: string[]; rest: string } {
	const fresh = [
		...new Set(
			entry
				.split(SEPARATOR)
				.map(kept)
				.filter((word) => word && !words.includes(word)),
		),
	]
	const room = Math.max(0, DICTATION_WORDS_MAX - words.length)
	return { words: [...words, ...fresh.slice(0, room)], rest: fresh.slice(room).join(', ') }
}

/**
 * What the box holds after a paste of several lines: each line a word of its own, with commas
 * between. Nothing for a paste of one line, which goes in as any paste does.
 */
export function pastedLines(
	pasted: string,
	value: string,
	start: number,
	end: number,
): string | undefined {
	if (!/[\r\n]/u.test(pasted.trim())) return
	return [value.slice(0, start), ...pasted.split(/[\r\n]/u), value.slice(end)]
		.map((part) => part.trim())
		.filter(Boolean)
		.join(', ')
}
