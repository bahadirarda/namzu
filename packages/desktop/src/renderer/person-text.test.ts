import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PERSON_TEXT_FOLD_AT, balancesLines } from './person-text.js'

const css = readFileSync(new URL('./person-text.css', import.meta.url), 'utf8')

describe('a sent text', () => {
	it('is balanced when it takes two or three lines, and only then', () => {
		expect([22, 44, 66, 88].map((height) => balancesLines(height, 22))).toEqual([
			false,
			true,
			true,
			false,
		])
		// A line height the page gives no number for balances nothing.
		expect(balancesLines(44, Number.NaN)).toBe(false)
	})

	it('is balanced in the bubble it was sent in', () => {
		expect(css).toMatch(
			/\.message-bubble \.person-text\[data-balanced\] \{\s*text-wrap: balance;\s*\}/,
		)
	})

	it('folds above 300px, and then shows 200px', () => {
		expect(PERSON_TEXT_FOLD_AT).toBe(300)
		expect(css).toMatch(/\.person-text\[data-folded\] \{\s*max-height: 200px;/)
	})
})
