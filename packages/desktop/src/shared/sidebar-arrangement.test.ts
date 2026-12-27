import { describe, expect, it } from 'vitest'
import {
	EMPTY_SIDEBAR_ARRANGEMENT,
	type SidebarArrangement,
	canAddSection,
	inPersonsOrder,
	keptInPlace,
	movedBeside,
	movedIntoSection,
	movedSectionBeside,
	sectionOf,
	sidebarArrangementFrom,
	withConversationReplaced,
	withNewSection,
	withSection,
	withoutSection,
} from './sidebar-arrangement.js'

const two: SidebarArrangement = {
	pinned: ['p1'],
	projects: ['x', 'y'],
	sections: [
		{ id: 'work', name: 'Work', conversations: ['a', 'b'], projects: ['x'] },
		{ id: 'later', name: 'Later', conversations: ['c'], projects: [], collapsed: true },
	],
}

describe('moving things between sections', () => {
	it('puts an item in one section only and moves nothing else', () => {
		const next = movedIntoSection(two, 'later', 'conversations', ['a'])
		expect(next.sections.map((section) => section.conversations)).toEqual([['b'], ['c', 'a']])
		expect(next.sections.map((section) => section.projects)).toEqual([['x'], []])
		expect(next.pinned).toEqual(['p1'])
		expect(sectionOf(next, 'conversations', 'a')?.id).toBe('later')
		// A project of the same id is another thing.
		expect(sectionOf(next, 'projects', 'a')).toBeUndefined()
	})

	it('only takes it out when no section is named', () => {
		const next = movedIntoSection(two, undefined, 'projects', ['x'])
		expect(next.sections.map((section) => section.projects)).toEqual([[], []])
		expect(next.sections.map((section) => section.conversations)).toEqual([['a', 'b'], ['c']])
	})

	it('leaves the other sections and the orders alone when one is removed, renamed or added', () => {
		expect(withoutSection(two, 'work')).toEqual({ ...two, sections: [two.sections[1]] })
		expect(withSection(two, 'work', (old) => ({ ...old, name: 'Now' })).sections).toEqual([
			{ ...two.sections[0], name: 'Now' },
			two.sections[1],
		])
		expect(withNewSection(two, 'new', 'New').sections).toEqual([
			...two.sections,
			{ id: 'new', name: 'New', conversations: [], projects: [] },
		])
		expect(movedSectionBeside(two, 'later', 'work', false).sections).toEqual([
			two.sections[1],
			two.sections[0],
		])
	})
})

describe('an order made by hand', () => {
	it('keeps what is not on screen beside its neighbours while the rest is moved', () => {
		// `away` was saved between `b` and `c` and is not listed now.
		const whole = keptInPlace(['a', 'b', 'c'], ['a', 'b', 'away', 'c'])
		expect(whole).toEqual(['a', 'b', 'away', 'c'])
		expect(movedBeside(whole, 'c', 'a', false)).toEqual(['c', 'a', 'b', 'away'])
		expect(keptInPlace(['a', 'b'], ['gone', 'b'])).toEqual(['gone', 'a', 'b'])
	})

	it('lists the named rows in that order and the others after them as they were', () => {
		expect(inPersonsOrder(['new', 'a', 'b', 'c'], ['c', 'a'], (id) => id)).toEqual([
			'c',
			'a',
			'new',
			'b',
		])
		expect(inPersonsOrder(['b', 'a'], [], (id) => id)).toEqual(['b', 'a'])
	})

	it('changes nothing for a move onto itself or onto a row that is not there', () => {
		expect(movedBeside(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b'])
		expect(movedBeside(['a', 'b'], 'a', 'z', true)).toEqual(['a', 'b'])
		expect(movedBeside(['a', 'b', 'c'], 'a', 'b', true)).toEqual(['b', 'a', 'c'])
	})
})

describe('an arrangement read back', () => {
	it('keeps what fits and leaves the rest out, an item in the first section that names it', () => {
		expect(
			sidebarArrangementFrom({
				pinned: ['a', 'a', 7, ''],
				projects: 'x',
				sections: [
					{ id: 's', name: '  Work  ', conversations: ['a'], projects: ['x'], collapsed: true },
					{ id: 't', name: 'Again', conversations: ['a', 'b'], projects: ['x'], collapsed: 1 },
					{ id: 's', name: 'Twice', conversations: ['z'] },
					{ id: 'u', name: '   ' },
					null,
				],
			}),
		).toEqual({
			pinned: ['a'],
			projects: [],
			sections: [
				{ id: 's', name: 'Work', conversations: ['a'], projects: ['x'], collapsed: true },
				{ id: 't', name: 'Again', conversations: ['b'], projects: [] },
			],
		})
		expect(sidebarArrangementFrom(undefined)).toEqual(EMPTY_SIDEBAR_ARRANGEMENT)
	})

	it('offers no section past the most that are kept', () => {
		let arrangement = EMPTY_SIDEBAR_ARRANGEMENT
		while (canAddSection(arrangement))
			arrangement = withNewSection(arrangement, `s${arrangement.sections.length}`, 'S')
		expect(sidebarArrangementFrom(arrangement).sections).toHaveLength(arrangement.sections.length)
	})
})

it('gives a conversation’s places to its new id, and changes nothing for one it does not hold', () => {
	const next = withConversationReplaced({ ...two, pinned: ['p1', 'a'] }, 'a', 'a2')
	expect(next.pinned).toEqual(['p1', 'a2'])
	expect(next.sections.map((section) => section.conversations)).toEqual([['a2', 'b'], ['c']])
	expect(withConversationReplaced(two, 'p1', 'p2').pinned).toEqual(['p2'])
	expect(withConversationReplaced(two, 'elsewhere', 'new')).toBe(two)
})
