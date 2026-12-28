import { describe, expect, it } from 'vitest'
import { SIDEBAR_PEEK, peekZone } from './sidebar-peek.js'

/** An element that stands, or does not stand, inside a control at the edge. */
const on = (atEdge: boolean) => ({ closest: () => (atEdge ? ({} as Element) : null) })

describe('asking for a closed sidebar at the window’s edge', () => {
	it('opens near the edge and hints a little farther off', () => {
		expect(peekZone({ x: SIDEBAR_PEEK.openPx, y: 100 }, 40, on(false))).toBe('open')
		expect(peekZone({ x: SIDEBAR_PEEK.hintPx, y: 100 }, 40, on(false))).toBe('hint')
		expect(peekZone({ x: SIDEBAR_PEEK.hintPx + 1, y: 100 }, 40, on(false))).toBe('far')
	})

	it('leaves the title bar, and a control that stands at the edge, to themselves', () => {
		expect(peekZone({ x: 4, y: 10 }, 40, on(false))).toBe('far')
		expect(peekZone({ x: 12, y: 100 }, 40, on(true))).toBe('far')
	})
})
