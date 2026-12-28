import { describe, expect, it, vi } from 'vitest'
import { remembered } from './remembered.js'

describe('what is read out of a text', () => {
	it('is worked out once for as long as the text is among the last ones', () => {
		const make = vi.fn((text: string) => ({ length: text.length }))
		const read = remembered(make, 2)
		const first = read('one')
		expect(read('one')).toBe(first)
		read('three')
		// Asked for again, so the other one is the oldest now.
		read('one')
		read('seven')
		expect(make.mock.calls.map(([text]) => text)).toEqual(['one', 'three', 'seven'])
		expect(read('one')).toBe(first)
		read('three')
		expect(make).toHaveBeenCalledTimes(4)
	})

	it('is not kept for a very long text', () => {
		const make = vi.fn((text: string) => ({ length: text.length }))
		const read = remembered(make, 2)
		const long = 'a'.repeat(200_000)
		read(long)
		read(long)
		expect(make).toHaveBeenCalledTimes(2)
	})
})
