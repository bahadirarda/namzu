import { describe, expect, it } from 'vitest'
import { paragraphBreak, replyPiece } from './reply-text.js'

describe('the texts of one reply', () => {
	it('stand a blank line apart whatever the seam holds', () => {
		expect(paragraphBreak('I will look.', 'Done.')).toBe('\n\n')
		expect(paragraphBreak('I will look.\n', 'Done.')).toBe('\n')
		expect(paragraphBreak('I will look.', '\n\nDone.')).toBe('')
		expect(paragraphBreak('', 'Done.')).toBe('')
		expect(paragraphBreak('I will look.', '')).toBe('')
	})

	it('are told apart by message and by text part', () => {
		expect(replyPiece({ messageId: 'a' })).not.toBe(replyPiece({ messageId: 'b' }))
		expect(replyPiece({ messageId: 'a', textPart: { id: '1' } })).not.toBe(
			replyPiece({ messageId: 'a', textPart: { id: '2' } }),
		)
		expect(replyPiece({})).toBeUndefined()
	})
})
