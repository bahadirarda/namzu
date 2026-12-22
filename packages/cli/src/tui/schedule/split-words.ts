/**
 * The words of a slash command, with quoted values kept whole: `--when "every 2h"`.
 *
 * A quote opens only where a word starts (or right after `=`) and closes only where a word ends,
 * so an apostrophe inside a sentence stays an apostrophe, and a Windows path keeps its
 * backslashes. Inside double quotes `\"` and `\\` stand for the character.
 */
export function splitWords(text: string): string[] {
	const words: string[] = []
	let word = ''
	let started = false
	let quote: '"' | "'" | undefined
	const space = (char: string | undefined) => char === undefined || /\s/u.test(char)
	for (let i = 0; i < text.length; i++) {
		const char = text[i] as string
		if (quote) {
			if (quote === '"' && char === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) {
				word += text[++i]
				continue
			}
			if (char === quote && space(text[i + 1])) {
				quote = undefined
				continue
			}
			word += char
			continue
		}
		if ((char === '"' || char === "'") && (!started || word.endsWith('='))) {
			quote = char
			started = true
			continue
		}
		if (/\s/u.test(char)) {
			if (started) words.push(word)
			word = ''
			started = false
			continue
		}
		word += char
		started = true
	}
	if (quote) throw new Error(`A quote is not closed: ${quote}${word}`)
	if (started) words.push(word)
	return words
}
