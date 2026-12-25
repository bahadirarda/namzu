import { describe, expect, it, vi } from 'vitest'
import { caretAfterWords } from './composer-caret.js'
import { slashQuery } from './composer-menu-model.js'

describe('a box that appears with words in it', () => {
	it('has its caret after them, so a named command is not asked for again', () => {
		const setSelectionRange = vi.fn()
		caretAfterWords({ value: '/trip-planner ', setSelectionRange })
		expect(setSelectionRange).toHaveBeenCalledWith(14, 14)
		// With the caret left before the words, the whole command list opened over them.
		expect(slashQuery('/trip-planner ', 0)).toBe('')
		expect(slashQuery('/trip-planner ', 14)).toBeNull()
	})
})
