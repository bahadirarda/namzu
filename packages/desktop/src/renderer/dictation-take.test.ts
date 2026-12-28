import { describe, expect, it } from 'vitest'
import { DictationTake } from './dictation-take.js'

/** A box with a dictation in it: words go where the caret was left, as the app does it. */
function box(start = '', at = start.length) {
	const take = new DictationTake(start)
	let text = start
	let caret = at
	return {
		say(words: string, selection = 0) {
			const written = take.write(text, caret, caret + selection, words)
			text = written.text
			caret = written.caret
			return text
		},
		moveTo(position: number) {
			caret = position
		},
		/** The person's own typing at `position`. */
		type(position: number, typed: string) {
			text = `${text.slice(0, position)}${typed}${text.slice(position)}`
			take.follow(text, position)
		},
		cancel: () => take.remove(text),
		/** The tidied text in the place of what was written; false where the box is left alone. */
		tidy(words: string) {
			const written = take.replace(text, words)
			if (!written) return false
			text = written.text
			caret = written.caret
			return true
		},
		get text() {
			return text
		},
		get caret() {
			return caret
		},
	}
}

describe('where the words go', () => {
	it('writes what was said before and after a pause as one text', () => {
		const draft = box()
		draft.say('open the notes')
		expect(draft.say('and write a list.')).toBe('open the notes and write a list.')
		expect(draft.caret).toBe(draft.text.length)
	})

	it('goes in at the caret and keeps what was there, spaced on both sides', () => {
		const draft = box('Please today.', 6)
		expect(draft.say('send it')).toBe('Please send it today.')
		expect(draft.caret).toBe('Please send it'.length)
	})

	it('keeps the space after what was said when the next words go in there', () => {
		const draft = box('end', 0)
		draft.say('the')
		expect(draft.say('very')).toBe('the very end')
	})

	it.each([
		['before punctuation', 'Hello.', 5, 'world', 'Hello world.'],
		['after an opening bracket', '()', 1, 'note', '(note)'],
		['after an opening quote', 'say "', 5, 'hello', 'say "hello'],
		['before the closing quote', 'say "hi"', 7, 'there', 'say "hi there"'],
		['at a new line', 'one\n', 4, 'two', 'one\ntwo'],
		['for punctuation of its own', 'one', 3, ', two', 'one, two'],
		['between scripts that use no spaces', '今日は', 3, '晴れです', '今日は晴れです'],
		['after a full-width stop', '了。', 2, '好的', '了。好的'],
		['between a spaced script and another', 'ok', 2, '好', 'ok 好'],
	])('%s', (_name, start, at, words, out) => {
		expect(box(start, at).say(words)).toBe(out)
	})

	it('writes over what is selected', () => {
		const draft = box('call Ann now', 5)
		expect(draft.say('Bora', 3)).toBe('call Bora now')
	})
})

describe('cancelling', () => {
	it('takes out what was written and leaves the rest as it was', () => {
		const draft = box('Please today.', 6)
		draft.say('send it')
		draft.say('again')
		expect(draft.cancel()).toEqual({ text: 'Please today.', caret: 6 })
	})

	it('puts back what was selected', () => {
		const draft = box('call Ann now', 5)
		draft.say('Bora', 3)
		draft.say('and Cem')
		expect(draft.cancel().text).toBe('call Ann now')
	})

	it('leaves what the person typed meanwhile, wherever it is', () => {
		const draft = box('note: ', 6)
		draft.say('one')
		draft.type(0, 'My ')
		draft.type(draft.text.length, ' and mine')
		draft.say('two')
		expect(draft.cancel().text).toBe('My note:  and mine')
	})

	it('leaves a stretch the person has changed, which is theirs now', () => {
		const draft = box()
		draft.say('the cat')
		draft.type(4, 'black ')
		draft.say('sat')
		expect(draft.cancel().text).toBe('the black cat')
	})

	it('takes words said inside earlier ones out with them', () => {
		const draft = box('keep ')
		draft.say('one three')
		draft.moveTo('keep one'.length)
		expect(draft.say('two')).toBe('keep one two three')
		expect(draft.cancel().text).toBe('keep ')
	})

	it('puts back the person’s words that a later piece was said over', () => {
		const draft = box('abc', 0)
		draft.say('one')
		// A selection that runs from the dictated word into the person's.
		draft.moveTo(0)
		draft.say('two', 'one abc'.length)
		expect(draft.text).toBe('two')
		expect(draft.cancel().text).toBe('abc')
	})

	it('takes out nothing when the box no longer holds what was written', () => {
		const take = new DictationTake('')
		take.write('', 0, 0, 'one')
		expect(take.remove('something else')).toEqual({ text: 'something else' })
	})
})

describe('tidying', () => {
	it('puts the tidied text in the place of all that was said, spaced as before', () => {
		const draft = box('Please today.', 6)
		draft.say('send uh')
		draft.say('send it')
		expect(draft.tidy('send it')).toBe(true)
		expect(draft.text).toBe('Please send it today.')
		expect(draft.caret).toBe('Please send it'.length)
	})

	it('leaves a box whose dictated words the person has changed', () => {
		const draft = box()
		draft.say('open the notes')
		draft.say('and write a list')
		draft.type(2, 'x')
		const before = draft.text
		expect(draft.tidy('Open the notes and write a list.')).toBe(false)
		expect(draft.text).toBe(before)
	})

	it('leaves a box where the words went to two places', () => {
		const draft = box('start: . end')
		draft.moveTo(7)
		draft.say('one')
		draft.moveTo(0)
		draft.say('two')
		const before = draft.text
		expect(draft.tidy('two one')).toBe(false)
		expect(draft.text).toBe(before)
	})

	it('keeps what was typed beside it, and can still be cancelled', () => {
		const draft = box('Say: ')
		draft.say('um hello')
		draft.type(0, '> ')
		expect(draft.tidy('Hello.')).toBe(true)
		expect(draft.text).toBe('> Say: Hello.')
		expect(draft.cancel().text).toBe('> Say: ')
	})

	it('puts back what was selected when a tidied dictation is cancelled', () => {
		const draft = box('keep THIS here', 5)
		draft.say('uh that', 4)
		expect(draft.tidy('that')).toBe(true)
		expect(draft.cancel().text).toBe('keep THIS here')
	})
})
