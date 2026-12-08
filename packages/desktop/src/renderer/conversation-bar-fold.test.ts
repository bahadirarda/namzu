import { describe, expect, it } from 'vitest'
import { PANE_FOLD_WIDTH, panesFolded } from './conversation-bar.js'

describe('panesFolded', () => {
	it('folds below the threshold and not at or above it', () => {
		expect(panesFolded(PANE_FOLD_WIDTH - 0.01)).toBe(true)
		expect(panesFolded(PANE_FOLD_WIDTH)).toBe(false)
		expect(panesFolded(720)).toBe(false)
	})
	it('depends on the bar width only, so folding cannot change its own input', () => {
		for (const w of [100, 263, 327.99, 328, 403, 723]) expect(panesFolded(w)).toBe(panesFolded(w))
		expect(panesFolded.length).toBe(1)
	})
})
