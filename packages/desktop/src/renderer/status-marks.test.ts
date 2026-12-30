import { expect, it } from 'vitest'
import { setStatusMarks, storedStatusMarks } from './status-marks.js'
import { viewState } from './view-state.js'

it('draws the marks of a start as the window last read them, and on when it never did', () => {
	expect(storedStatusMarks()).toBe(true)
	setStatusMarks(false)
	expect(storedStatusMarks()).toBe(false)
	expect(viewState.getItem('namzu.status-marks.on')).toBe('false')
	setStatusMarks(true)
	expect(storedStatusMarks()).toBe(true)
	expect(
		storedStatusMarks({
			getItem: () => {
				throw new Error('unreadable')
			},
		}),
	).toBe(true)
})
