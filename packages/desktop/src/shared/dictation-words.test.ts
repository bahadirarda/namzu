import { describe, expect, it } from 'vitest'
import {
	DICTATION_WORDS_MAX,
	DICTATION_WORD_MAX,
	addedWords,
	isDictationWords,
	pastedLines,
} from './dictation-words.js'
import { desktopSettingsPatch, storedDesktopSettings } from './settings-protocol.js'

describe('the words to spell right', () => {
	it('takes several at once, whichever comma is between them, without quotes around them', () => {
		expect(addedWords(' "Lumitree" , Elif，佐藤、 نمر، “Namzu”, , Lumitree', ['Namzu'])).toEqual({
			words: ['Namzu', 'Lumitree', 'Elif', '佐藤', 'نمر'],
			rest: '',
		})
	})

	it('cuts a word that is too long, between characters', () => {
		const long = `${'a'.repeat(DICTATION_WORD_MAX - 1)}🍊`
		expect(addedWords(long, []).words).toEqual(['a'.repeat(DICTATION_WORD_MAX - 1)])
		expect(addedWords('b'.repeat(70), []).words).toEqual(['b'.repeat(DICTATION_WORD_MAX)])
	})

	it('leaves in the box what no longer fits', () => {
		const full = Array.from({ length: DICTATION_WORDS_MAX - 1 }, (_, at) => `w${at}`)
		const next = addedWords('one, two, three', full)
		expect(next.words).toHaveLength(DICTATION_WORDS_MAX)
		expect(next.words.at(-1)).toBe('one')
		expect(next.rest).toBe('two, three')
	})

	it('puts the lines of a paste in the box with commas between, around the selection', () => {
		expect(pastedLines('Ada\r\nAlan\n\n Grace ', 'x y', 2, 3)).toBe('x, Ada, Alan, Grace')
		expect(pastedLines('Ada\nAlan', '', 0, 0)).toBe('Ada, Alan')
		expect(pastedLines('one line only\n', '', 0, 0)).toBeUndefined()
	})

	it('is saved only as a list the clean-up can take', () => {
		expect(desktopSettingsPatch({ dictationWords: ['Lumitree'] })).toEqual({
			dictationWords: ['Lumitree'],
		})
		for (const wrong of [
			'Lumitree',
			[''],
			['a\nb'],
			['a'.repeat(DICTATION_WORD_MAX + 1)],
			Array.from({ length: DICTATION_WORDS_MAX + 1 }, () => 'a'),
			[1],
		]) {
			expect(isDictationWords(wrong), JSON.stringify(wrong).slice(0, 40)).toBe(false)
			expect(() => desktopSettingsPatch({ dictationWords: wrong })).toThrow()
		}
		expect(storedDesktopSettings({ dictationWords: [''] }).dictationWords).toEqual([])
	})
})
