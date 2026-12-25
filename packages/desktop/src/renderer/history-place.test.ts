import { describe, expect, it } from 'vitest'

import { historyPlace } from './history-place.js'

const here = {
	scheduled: false,
	projectId: '',
	sessionId: '',
	chatProject: false,
	settled: true,
}
const home = { view: 'conversation', projectId: '', sessionId: '' }

describe('historyPlace', () => {
	it('records the new conversation that needs no project', () => {
		expect(historyPlace(here)).toEqual(home)
	})

	it('takes the chat folder made behind that box for the same place', () => {
		expect(historyPlace({ ...here, projectId: 'chat', chatProject: true })).toEqual(home)
	})

	it('records nothing while the app is still finding where it opens', () => {
		expect(historyPlace({ ...here, settled: false })).toBeUndefined()
	})

	it('records a project home, a conversation and Scheduled as they are', () => {
		expect(historyPlace({ ...here, projectId: 'garden' })).toEqual({
			view: 'conversation',
			projectId: 'garden',
			sessionId: '',
		})
		expect(
			historyPlace({ ...here, projectId: 'chat', sessionId: 'one', chatProject: true }),
		).toEqual({ view: 'conversation', projectId: 'chat', sessionId: 'one' })
		expect(historyPlace({ ...here, scheduled: true })).toEqual({ view: 'scheduled' })
	})
})
