import { expect, it } from 'vitest'
import { boxWordsFit, joinBoxWords } from './home-place.js'

it('joins two boxes only up to the length a stored draft may have', () => {
	const held = 'a'.repeat(30_000)
	expect(joinBoxWords(held, 'b'.repeat(19_999))).toHaveLength(50_000)
	expect(boxWordsFit(held, 'b'.repeat(19_999))).toBe(true)
	expect(boxWordsFit(held, 'b'.repeat(20_000))).toBe(false)
	expect(boxWordsFit(held, 'b'.repeat(25_000))).toBe(false)
})

it('lets words of any length go to an empty box', () => {
	expect(boxWordsFit('', 'b'.repeat(60_000))).toBe(true)
})
