import { describe, expect, it } from 'vitest'
import { joinText, replyPiece } from './reply-text.js'

describe('the texts of one reply', () => {
	it('stand a blank line apart whatever the seam holds', () => {
		expect(joinText('I will look.', 'Done.')).toBe('I will look.\n\nDone.')
		expect(joinText('I will look.\n', 'Done.')).toBe('I will look.\n\nDone.')
		expect(joinText('I will look.', '\n\nDone.')).toBe('I will look.\n\nDone.')
		expect(joinText('', 'Done.')).toBe('Done.')
		expect(joinText('I will look.', '')).toBe('I will look.')
	})

	it('read the same however the second text is cut', () => {
		expect(joinText('The answer is', ' 42.')).toBe('The answer is 42.')
		expect(joinText(joinText('The answer is', ' '), '42.')).toBe('The answer is 42.')
		expect(joinText(joinText('Look.', '\n'), '\nDone.')).toBe('Look.\n\nDone.')
	})

	it('adds no line inside code', () => {
		expect(joinText("```js\nconst a = 'he", "llo'")).toBe("```js\nconst a = 'hello'")
		expect(joinText('Run `pnpm', 'test` now.')).toBe('Run `pnpmtest` now.')
		expect(joinText('```\nx\n```', 'Done.')).toBe('```\nx\n```\n\nDone.')
	})

	it('are told apart by message and by text part', () => {
		expect(replyPiece({ messageId: 'a' })).not.toBe(replyPiece({ messageId: 'b' }))
		expect(replyPiece({ messageId: 'a', textPart: { id: '1' } })).not.toBe(
			replyPiece({ messageId: 'a', textPart: { id: '2' } }),
		)
		expect(replyPiece({})).toBeUndefined()
	})
})
