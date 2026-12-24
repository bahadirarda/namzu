import { describe, expect, it } from 'vitest'
import { cursorHeldInPane } from './browser-show.js'

const staying = ['terminal', 'browser']
const field = (pane: string | null, isField = true) => ({
	matches: () => isField,
	closest: () => (pane ? ({ getAttribute: () => pane } as unknown as Element) : null),
})

describe('cursorHeldInPane', () => {
	it('keeps the pane a person types in from being changed under them', () => {
		expect(cursorHeldInPane(field('browser'), false, staying)).toBe(true)
		// Beside the conversation another pane's field stays on screen; under the one pane it would not.
		expect(cursorHeldInPane(field('terminal'), false, staying)).toBe(false)
		expect(cursorHeldInPane(field('terminal'), true, staying)).toBe(true)
		// A full grid gives the Browser pane another pane's place.
		expect(cursorHeldInPane(field('files'), false, staying)).toBe(true)
	})

	it('keeps the Files pane’s own field from being changed by a file that would open there', () => {
		const both = ['files', 'terminal']
		expect(cursorHeldInPane(field('files'), false, both, 'files')).toBe(true)
		expect(cursorHeldInPane(field('terminal'), false, both, 'files')).toBe(false)
	})

	it('does not hold it for the composer, a button in a pane or no focus at all', () => {
		expect(cursorHeldInPane(field(null), true, staying)).toBe(false)
		expect(cursorHeldInPane(field('browser', false), true, staying)).toBe(false)
		expect(cursorHeldInPane(null, true, staying)).toBe(false)
	})
})
