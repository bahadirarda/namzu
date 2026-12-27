import { describe, expect, it } from 'vitest'

import {
	type SessionWarning,
	type WarningsViewState,
	addWarning,
	dismissedByClosing,
	openWarnings,
	warningsKey,
} from './warnings.js'

/** `/warnings`: closing takes away what was read, and nothing that was not or was kept. */

const three = ['a', 'b', 'c'].reduce<readonly SessionWarning[]>(
	(list, text) => addWarning(list, 'Startup', text),
	[],
)

function press(view: WarningsViewState, input: string, key: object = {}): WarningsViewState {
	const step = warningsKey(view, input, key, 80)
	if (step.kind === 'copy') throw new Error('copied')
	return step.view
}

describe('the session warnings', () => {
	it('keeps one of the same warning', () => {
		expect(addWarning(three, 'Startup', 'a')).toBe(three)
		expect(addWarning(three, 'MCP · x', 'a').map((w) => w.id)).toEqual([1, 2, 3, 4])
	})

	it('dismisses on closing only those that were on screen', () => {
		const view = press(openWarnings(three), '', { rightArrow: true })

		expect([...dismissedByClosing(view)]).toEqual([1, 2])
	})

	it('keeps the one k was pressed on, and closes after the last', () => {
		const second = press(openWarnings(three), 'k')
		expect(second.current).toBe(1)
		expect([...dismissedByClosing(second)]).toEqual([2])

		const last = press(second, '', { rightArrow: true })
		expect(warningsKey(last, 'k', {}, 80).kind).toBe('close')
	})

	it('copies the text shown with Ctrl+O', () => {
		expect(warningsKey(openWarnings(three), 'o', { ctrl: true }, 80)).toEqual({
			kind: 'copy',
			text: 'a',
		})
	})
})
