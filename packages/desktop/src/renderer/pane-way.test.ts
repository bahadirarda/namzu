import { describe, expect, it } from 'vitest'
import type { ProjectView } from '../shared/protocol.js'
import { PaneWay, type WaitingConversation } from './pane-way.js'

const project = (id: string, more: Partial<ProjectView> = {}) =>
	({ id, trusted: true, status: 'ready', ...more }) as ProjectView

/** A pane on which the name of project `p`, still connecting, was pressed. */
function owing() {
	const count = { current: 0 }
	const way = new PaneWay(count)
	const generation = way.begin()
	way.owed = { id: 'p', generation }
	return { way, count, generation }
}

describe('a project that is owed its opening', () => {
	it('opens once it is connected and trusted, and once only', () => {
		const { way } = owing()
		expect(way.opensIn('p')).toBe(true)
		expect(way.due([project('p', { status: 'connecting' })], false)).toBeUndefined()
		expect(way.due([project('p', { trusted: false })], false)).toBeUndefined()
		const due = way.due([project('p')], false)
		expect(due?.item.id).toBe('p')
		expect(way.due([project('p')], false)).toBeUndefined()
		if (due) way.opened(due.owed)
		expect(way.owed).toBeUndefined()
	})

	it('is not opened after any other press', () => {
		const { way } = owing()
		way.begin()
		expect(way.leadsTo).toBeUndefined()
		expect(way.pending).toBe(false)
		expect(way.due([project('p')], false)).toBeUndefined()
		expect(way.owed).toBeUndefined()
	})

	it('waits for a conversation pressed since, and for a terminal chosen since', () => {
		const { way } = owing()
		way.waiting = { navigation: 1 } as WaitingConversation
		expect(way.due([project('p')], false)).toBeUndefined()
		expect(way.forget()).toBe(true)
		expect(way.forget()).toBe(false)
		if (way.owed) way.owed.behind = true
		expect(way.due([project('p')], true)).toBeUndefined()
		expect(way.due([project('p')], false)).toBeDefined()
	})

	it('gives way where a terminal was in front before it was pressed', () => {
		const { way } = owing()
		expect(way.due([project('p')], true)).toBeDefined()
	})

	it('leaves the files that waited for it where its folder cannot start', () => {
		const { way, generation } = owing()
		way.owed = { id: 'p', generation, held: 'home' }
		way.due([project('p', { status: 'error' })], false)
		expect(way.owed).toMatchObject({ id: 'p', held: undefined })
	})

	it('opens on a new conversation where that was pressed on its page', () => {
		const { way } = owing()
		way.opensNew()
		expect(way.opensIn('p')).toBe(false)
		// What is typed on that page is for it all the same.
		expect(way.arrivesIn('p')).toBe(true)
		expect(way.arrivesIn('other')).toBe(false)
		expect(way.due([project('p')], false)?.owed.asNew).toEqual({})
	})
})

describe('a way that fails', () => {
	it('comes back to the page it began on, whose project is owed its opening again', () => {
		const { way } = owing()
		way.shows('p', '')
		const next = way.begin()
		expect(way.back(next, 'p')).toBe(true)
		expect(way.opensIn('p')).toBe(true)
	})

	it('comes back to it also where the project was just opening', () => {
		const { way } = owing()
		const due = way.due([project('p')], false)
		const next = way.begin()
		expect(way.back(next, 'p')).toBe(true)
		// The opening it took the place of ends, and the new one stands.
		if (due) way.opened(due.owed)
		expect(way.due([project('p')], false)).toBeDefined()
	})

	it('does not ask an opening that failed by itself for the same again', () => {
		const { way, generation } = owing()
		way.due([project('p')], false)
		expect(way.back(generation, 'p')).toBe(false)
	})

	it('does not come back to a page the pane has left', () => {
		for (const [projectId, sessionId] of [
			['other', ''],
			['p', 'chat'],
		] as const) {
			const { way } = owing()
			const next = way.begin()
			way.shows(projectId, sessionId)
			expect(way.back(next, 'p')).toBe(false)
		}
	})
})

describe('the draft a project goes back to', () => {
	it('is the one chosen last, whenever an older one is there', () => {
		const { way, generation } = owing()
		const newer = way.begin()
		way.choose('p', 'new', newer)
		way.choose('p', 'late', generation)
		expect(way.draftOf('p')).toBe('new')
		way.choose('p', 'next', way.begin())
		expect(way.draftOf('p')).toBe('next')
		expect(way.draftOf('other')).toBeUndefined()
	})

	it('is one made in the background where nothing newer was chosen', () => {
		const { way, generation } = owing()
		way.begin()
		way.choose('p', 'late', generation)
		expect(way.draftOf('p')).toBe('late')
	})
})

it('New is the same one until it is there or another way began', () => {
	const way = new PaneWay({ current: 0 })
	expect(way.makingNew).toBe(false)
	const made = way.begin()
	way.makes(made)
	expect(way.makingNew).toBe(true)
	way.begin()
	expect(way.makingNew).toBe(false)
	const again = way.begin()
	way.makes(again)
	way.made(made)
	expect(way.makingNew).toBe(true)
	way.made(again)
	expect(way.makingNew).toBe(false)
})
