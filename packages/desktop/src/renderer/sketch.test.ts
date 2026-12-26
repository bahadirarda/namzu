import { describe, expect, it } from 'vitest'
import { EMPTY_HISTORY, type Mark, change, pins, redo, undo } from './sketch.js'

const note = (text: string) => ({ kind: 'note', text, at: [1, 1] }) as unknown as Mark

describe('marks on a picture', () => {
	it('are taken back and put again one step at a time, losing none', () => {
		const one = [note('one')]
		const two = [...one, note('two')]
		const drawn = change(change(EMPTY_HISTORY, one), two)
		expect(undo(drawn).marks).toEqual(one)
		expect(undo(undo(drawn)).marks).toEqual([])
		expect(redo(redo(undo(undo(drawn)))).marks).toEqual(two)
		expect(undo(EMPTY_HISTORY)).toBe(EMPTY_HISTORY)
		expect(redo(drawn)).toBe(drawn)
	})

	it('drop only what was taken back once something new is drawn', () => {
		const drawn = change(change(EMPTY_HISTORY, [note('one')]), [note('one'), note('two')])
		const after = change(undo(drawn), [note('one'), note('three')])
		expect(redo(after)).toBe(after)
		expect(undo(after).marks).toEqual([note('one')])
	})

	it('number their pins after the ones the picture already carries', () => {
		expect(pins([note('a'), note('b')], 2).map((pin) => pin.number)).toEqual([3, 4])
	})
})
