import { describe, expect, it } from 'vitest'
import { authoredText, joinComposed, materialRanges } from '../shared/composed-message.js'
import { type LineReference, formatReferenceDraft, readReferenceDraft } from './line-reference.js'

const read = (excerpt: string, note: string) => expect.objectContaining(passage(excerpt, note))

const passage = (excerpt: string, note?: string): LineReference => ({
	path: '',
	start: 0,
	end: 0,
	excerpt,
	quote: true,
	...(note === undefined ? {} : { note }),
})

describe('a message composed of words and blocks', () => {
	it('reads back a passage with its comment, and one marked without a comment', () => {
		const references = [passage('the reply\n\nsaid this', 'not so'), passage('and this', '')]
		const message = formatReferenceDraft('Look.', references)
		expect(authoredText(message)).toBe('Look.')
		expect(readReferenceDraft(message)).toEqual({
			text: 'Look.',
			references: [read('the reply\n\nsaid this', 'not so'), read('and this', '')],
		})
	})

	it('joins two messages with the words of both above the blocks of both', () => {
		const first = formatReferenceDraft('first', [passage('one', 'a')])
		const second = formatReferenceDraft('second', [passage('two', 'b')])
		expect(readReferenceDraft(joinComposed(first, second))).toEqual({
			text: 'first\n\nsecond',
			references: [read('one', 'a'), read('two', 'b')],
		})
		expect(joinComposed('', second)).toBe(second)
		expect(joinComposed(first, '')).toBe(first)
	})

	it('calls the quoted passage material and the comment on it the person’s', () => {
		const message = formatReferenceDraft('Mine.', [passage('theirs', 'my note')])
		const theirs = materialRanges(message, message.length)
			.map(({ start, end }) => message.slice(start, end))
			.join('')
		expect(theirs).toContain('theirs')
		expect(theirs).not.toContain('my note')
		expect(theirs).not.toContain('Mine.')
	})

	it('keeps pasted words pasted, and takes no more stretches than the engine does', () => {
		const prompt = 'ab '.repeat(100)
		const pasted = Array.from({ length: 80 }, (_, at) => ({ start: at * 3, end: at * 3 + 1 }))
		const ranges = materialRanges(prompt, prompt.length, pasted)
		expect(ranges).toHaveLength(64)
		for (const { start, end } of pasted)
			expect(ranges.some((range) => range.start <= start && range.end >= end)).toBe(true)
	})
})
