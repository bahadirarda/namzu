import { describe, expect, it } from 'vitest'
import { rowBeside, tabStop } from './message-rows.js'

describe('moving between messages', () => {
	it('stops Tab at the row the reader was last on, or the newest', () => {
		expect(tabStop(5, 2)).toBe(2)
		expect(tabStop(5, -1)).toBe(4)
		expect(tabStop(3, 7)).toBe(2)
		expect(tabStop(0, -1)).toBe(-1)
	})

	it('goes to the neighbour with Up and Down and nowhere past either end', () => {
		expect(rowBeside(2, 'ArrowUp', 5)).toBe(1)
		expect(rowBeside(2, 'ArrowDown', 5)).toBe(3)
		expect(rowBeside(0, 'ArrowUp', 5)).toBeUndefined()
		expect(rowBeside(4, 'ArrowDown', 5)).toBeUndefined()
		expect(rowBeside(2, 'PageDown', 5)).toBeUndefined()
		expect(rowBeside(-1, 'ArrowDown', 5)).toBeUndefined()
	})
})
