import { describe, expect, it } from 'vitest'
import { splitRoom } from './split-room.js'

describe('the room a split is made in', () => {
	it('is what the window holds, less the tab strip, or less if the page asks for less', () => {
		expect(splitRoom([1280, 820], 1)).toEqual({ width: 1280, height: 788 })
		expect(splitRoom([1280, 820], 1, { width: 700, height: 500 })).toEqual({
			width: 700,
			height: 500,
		})
	})
	it('is measured in the page’s own pixels when the page is zoomed', () => {
		// Zoomed out, the page has more room than the window's own count says.
		expect(splitRoom([576, 900], 0.6, { width: 760, height: 1400 })).toEqual({
			width: 760,
			height: 1400,
		})
		// Zoomed in, it has less.
		expect(splitRoom([1500, 900], 1.5)).toEqual({ width: 1000, height: 568 })
	})
})
