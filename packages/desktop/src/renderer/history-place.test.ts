import { describe, expect, it } from 'vitest'

import { boxWaitsForTab, historyPlace, paneAtHome } from './history-place.js'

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

describe('a home that Back returned to', () => {
	const pane = (over: { launch?: boolean; held?: string; sessionId?: string; tab?: string }) => {
		const input = {
			launch: over.launch ?? false,
			held: over.held,
			activeTabId: over.tab ?? 'sent',
			sessionId: over.sessionId ?? '',
		}
		const atHome = paneAtHome(input)
		return { atHome, waits: boxWaitsForTab({ ...input, atHome }) }
	}

	it('takes words, with the sent conversation still a tab of the strip', () => {
		expect(pane({ held: 'sent' })).toEqual({ atHome: true, waits: false })
	})

	it('gives way once a conversation is shown or another tab is in front', () => {
		expect(pane({ held: 'sent', sessionId: 'sent' })).toEqual({ atHome: false, waits: false })
		expect(pane({ held: 'sent', tab: 'moved-in' })).toEqual({ atHome: false, waits: true })
	})

	it('has the first conversation of a home-screen start in front once it is shown', () => {
		expect(pane({ launch: true, sessionId: 'made', tab: 'made' })).toEqual({
			atHome: false,
			waits: false,
		})
	})

	it('leaves the home-screen start and a pane that is opening its tab as they were', () => {
		expect(pane({ launch: true })).toEqual({ atHome: true, waits: false })
		expect(pane({})).toEqual({ atHome: false, waits: true })
	})
})
