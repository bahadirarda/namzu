import { describe, expect, it } from 'vitest'
import { moveToRow, numberRows, rowBeside, tabStop } from './message-rows.js'
import { readingEvent } from './scroll-follow.js'

describe('moving between messages', () => {
	it('stops Tab at the row the reader was last on, or the newest', () => {
		expect(tabStop(5, 2)).toBe(2)
		expect(tabStop(5, -1)).toBe(4)
		expect(tabStop(3, 7)).toBe(2)
		expect(tabStop(0, -1)).toBe(-1)
	})

	it('goes to the first and the last with Home and End, and nowhere when already there', () => {
		expect(rowBeside(2, 'Home', 5)).toBe(0)
		expect(rowBeside(2, 'End', 5)).toBe(4)
		expect(rowBeside(0, 'Home', 5)).toBeUndefined()
		expect(rowBeside(4, 'End', 5)).toBeUndefined()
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

describe('numbering the messages', () => {
	const written: string[] = []
	const row = (name: string) =>
		({
			setAttribute: (key: string, value: string) => written.push(`${name} ${key}=${value}`),
		}) as unknown as Element

	it('writes nothing for the same rows, and two Tab stops when the stop moves', () => {
		const rows = [row('a'), row('b'), row('c')]
		const first = numberRows(rows, 2, { rows: [], stop: -1 })
		expect(written).toHaveLength(12)

		written.length = 0
		expect(numberRows([...rows], 2, first)).toEqual(first)
		expect(written).toEqual([])

		numberRows([...rows], 0, first)
		expect(written).toEqual(['c tabindex=-1', 'a tabindex=0'])

		written.length = 0
		numberRows([...rows, row('d')], 3, first)
		expect(written).toContain('a aria-setsize=4')
	})
})

describe('moving to another message with the keyboard', () => {
	it('says the reader is there before anything moves', () => {
		const done: string[] = []
		const from = {
			dispatchEvent: (event: Event) => {
				done.push(`${event.type} ${event.bubbles}`)
				return true
			},
		} as unknown as Element
		const to = {
			focus: () => done.push('focus'),
			scrollIntoView: () => done.push('scroll'),
		} as unknown as HTMLElement
		moveToRow(from, to)
		expect(done).toEqual([`${readingEvent} true`, 'focus', 'scroll'])
	})
})
