import { describe, expect, it } from 'vitest'

import { paneAvailableBeforeStart } from './conversation-bar.js'

describe('the pane buttons before the first message', () => {
	it('offers only Terminal and Browser', () => {
		expect(paneAvailableBeforeStart('terminal')).toBe(true)
		expect(paneAvailableBeforeStart('browser')).toBe(true)
	})

	it('hides the panes that act on a conversation', () => {
		for (const kind of ['session', 'changes', 'files', 'tasks'] as const)
			expect(paneAvailableBeforeStart(kind)).toBe(false)
	})
})
