import { describe, expect, it } from 'vitest'
import { joinBoxWords } from './home-place.js'
import { formatReferenceDraft, readReferenceDraft } from './line-reference.js'

const comment = (excerpt: string, note: string) => ({
	path: 'a.ts',
	start: 1,
	end: 2,
	excerpt,
	note,
})

describe('the words of two boxes that become one', () => {
	it('keeps both, the box’s own first, and does not say the same words twice', () => {
		expect(joinBoxWords('held', 'moved')).toBe('held\nmoved')
		expect(joinBoxWords('', 'moved')).toBe('moved')
		expect(joinBoxWords('held', '')).toBe('held')
		expect(joinBoxWords('same', 'same')).toBe('same')
	})

	it('keeps the words of both above the lines they comment on, and every comment', () => {
		const held = formatReferenceDraft('first', [comment('one', 'why one?')])
		const moved = formatReferenceDraft('second', [comment('one', 'and why?')])
		expect(readReferenceDraft(joinBoxWords(held, moved))).toEqual({
			text: 'first\nsecond',
			references: [comment('one', 'why one?\nand why?')],
		})
	})

	it('keeps two passages apart where they stand under the same line numbers', () => {
		const held = formatReferenceDraft('', [comment('one', 'old words')])
		const moved = formatReferenceDraft('', [comment('two', 'new words')])
		expect(readReferenceDraft(joinBoxWords(held, moved)).references).toEqual([
			comment('one', 'old words'),
			comment('two', 'new words'),
		])
	})
})
