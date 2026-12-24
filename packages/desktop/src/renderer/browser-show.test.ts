import { describe, expect, it } from 'vitest'
import { cursorHeldInPane } from './browser-show.js'

const field = (pane: string | null, isField = true) => ({
	matches: () => isField,
	closest: () => (pane ? ({ getAttribute: () => pane } as unknown as Element) : null),
})

describe('cursorHeldInPane', () => {
	it('keeps the pane a person types in from being changed under them', () => {
		expect(cursorHeldInPane(field('browser'), false)).toBe(true)
		// Beside the conversation another pane's field stays on screen; under the one pane it would not.
		expect(cursorHeldInPane(field('terminal'), false)).toBe(false)
		expect(cursorHeldInPane(field('terminal'), true)).toBe(true)
	})

	it('does not hold it for the composer, a button in a pane or no focus at all', () => {
		expect(cursorHeldInPane(field(null), true)).toBe(false)
		expect(cursorHeldInPane(field('browser', false), true)).toBe(false)
		expect(cursorHeldInPane(null, true)).toBe(false)
	})
})
