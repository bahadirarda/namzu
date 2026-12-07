import { expect, it } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import {
	DEFAULT_SIDEBAR_VIEW,
	type SidebarView,
	sidebarViewAtDefaults,
	sidebarViewFrom,
	withSidebarSort,
} from '../shared/sidebar-sections.js'
import {
	compareConversationBy,
	compareConversationOrder,
	conversationCreatedTime,
} from './conversation-order.js'
import { recentSections } from './sidebar-date-groups.js'

/** A UUIDv7 id whose first 48 bits are `ms`, so ids sort by when they were made. */
function idAt(ms: number, tail = '0000'): string {
	const hex = ms.toString(16).padStart(12, '0')
	return `${hex.slice(0, 8)}-${hex.slice(8)}-7${tail.slice(0, 3)}-8${tail.slice(0, 3)}-000000000000`
}
const local = (d: number, h = 12) => new Date(2026, 10, d, h).getTime()
const view = (
	title: string,
	created: number,
	updated: number,
	extra: Partial<ConversationView> = {},
): ConversationView => ({
	id: idAt(created),
	projectId: 'p1',
	title,
	updatedAt: new Date(updated).toISOString(),
	...extra,
})
const sorted = (rows: ConversationView[], sidebar: Partial<SidebarView>) =>
	[...rows].sort(compareConversationBy({ ...DEFAULT_SIDEBAR_VIEW, ...sidebar })).map((r) => r.title)

const rows = [
	view('beta', local(2), local(9)),
	view('Alpha', local(3), local(5)),
	view('gamma 10', local(4), local(7)),
	view('gamma 2', local(1), local(8)),
	view('pinned late', local(0), local(1), { pinned: true }),
]

it('keeps the saved order when the choice is Last updated, newest first', () => {
	expect(compareConversationBy(DEFAULT_SIDEBAR_VIEW)).toBe(compareConversationOrder)
	expect(sorted(rows, {})).toEqual(['pinned late', 'beta', 'gamma 2', 'gamma 10', 'Alpha'])
})

it('reverses Last updated, and keeps pinned first both ways', () => {
	expect(sorted(rows, { ascending: true })).toEqual([
		'pinned late',
		'Alpha',
		'gamma 10',
		'gamma 2',
		'beta',
	])
})

it('sorts Date created from the time inside the id', () => {
	expect(conversationCreatedTime(rows[1] as ConversationView)).toBe(local(3))
	expect(conversationCreatedTime({ ...(rows[1] as ConversationView), id: 'not-a-uuid' })).toBe(0)
	expect(sorted(rows, { sortBy: 'created' })).toEqual([
		'pinned late',
		'gamma 10',
		'Alpha',
		'beta',
		'gamma 2',
	])
	expect(sorted(rows, { sortBy: 'created', ascending: true })).toEqual([
		'pinned late',
		'gamma 2',
		'beta',
		'Alpha',
		'gamma 10',
	])
})

it('sorts Name without regard to case, with numbers in order', () => {
	expect(sorted(rows, { sortBy: 'name', ascending: true })).toEqual([
		'pinned late',
		'Alpha',
		'beta',
		'gamma 2',
		'gamma 10',
	])
	expect(sorted(rows, { sortBy: 'name', ascending: false })).toEqual([
		'pinned late',
		'gamma 10',
		'gamma 2',
		'beta',
		'Alpha',
	])
})

it('breaks a tie by id, the larger id first when newest first', () => {
	const a = view('same', 1_000, 5_000)
	const b = view('same', 2_000, 5_000)
	expect([a, b].sort(compareConversationBy(DEFAULT_SIDEBAR_VIEW))[0]).toBe(b)
	expect(
		[b, a].sort(
			compareConversationBy({ ...DEFAULT_SIDEBAR_VIEW, sortBy: 'name', ascending: true }),
		)[0],
	).toBe(a)
})

it('chooses Name from A to Z, and a date sort newest first', () => {
	const named = withSidebarSort(DEFAULT_SIDEBAR_VIEW, 'name')
	expect(named).toMatchObject({ sortBy: 'name', ascending: true })
	expect(withSidebarSort(named, 'created')).toMatchObject({ sortBy: 'created', ascending: false })
	expect(withSidebarSort(named, 'name')).toBe(named)
})

it('knows when everything is at its default, and reads a damaged value back piece by piece', () => {
	expect(sidebarViewAtDefaults(DEFAULT_SIDEBAR_VIEW)).toBe(true)
	expect(sidebarViewAtDefaults({ ...DEFAULT_SIDEBAR_VIEW, showEmptyFolders: false })).toBe(false)
	expect(sidebarViewAtDefaults({ ...DEFAULT_SIDEBAR_VIEW, ascending: true })).toBe(false)
	expect(sidebarViewFrom(undefined)).toEqual(DEFAULT_SIDEBAR_VIEW)
	expect(sidebarViewFrom('x')).toEqual(DEFAULT_SIDEBAR_VIEW)
	expect(
		sidebarViewFrom({
			groupBy: 'folder',
			sortBy: 'bogus',
			ascending: 'yes',
			showEmptyFolders: false,
		}),
	).toEqual({ ...DEFAULT_SIDEBAR_VIEW, groupBy: 'folder', showEmptyFolders: false })
})

const now = local(10, 15)
const projects = new Map([
	['p1', { name: 'Zeta' }],
	['p2', { name: 'alpha' }],
	['chat', { name: 'Chat', isChat: true }],
])

it('groups by the day by default, pinned first', () => {
	const list = [
		view('t', local(10, 9), local(10, 9)),
		view('p', local(1), local(1), { pinned: true }),
		view('y', local(9, 9), local(9, 9)),
	]
	expect(recentSections(list, now).map((s) => s.label)).toEqual(['Pinned', 'Today', 'Yesterday'])
})

it('lists the oldest day first when ascending', () => {
	const list = [view('t', local(10, 9), local(10, 9)), view('y', local(9, 9), local(9, 9))]
	expect(
		recentSections(list, now, { ...DEFAULT_SIDEBAR_VIEW, ascending: true }).map((s) => s.label),
	).toEqual(['Yesterday', 'Today'])
})

it('groups by created day when sorting by Date created', () => {
	const list = [view('made-yesterday-touched-today', local(9, 9), local(10, 9))]
	const custom = { ...DEFAULT_SIDEBAR_VIEW, sortBy: 'created' as const }
	expect(recentSections(list, now, custom).map((s) => s.label)).toEqual(['Yesterday'])
	expect(recentSections(list, now).map((s) => s.label)).toEqual(['Today'])
})

it('groups by folder with titles A to Z, a plain chat as "No project", pinned first', () => {
	const list = [
		view('a', 3, 3),
		{ ...view('b', 2, 2), projectId: 'p2' },
		{ ...view('c', 1, 1), projectId: 'chat' },
		{ ...view('d', 4, 4, { pinned: true }), projectId: 'p2' },
	]
	const folder = { ...DEFAULT_SIDEBAR_VIEW, groupBy: 'folder' as const }
	const sections = recentSections(list, now, folder, projects)
	expect(sections.map((s) => s.label)).toEqual(['Pinned', 'alpha', 'No project', 'Zeta'])
	expect(sections.map((s) => s.key)).toEqual(['pinned', 'folder:p2', 'folder:chat', 'folder:p1'])
	const reversed = recentSections(list, now, { ...folder, sortBy: 'name' }, projects)
	expect(reversed.map((s) => s.label)).toEqual(['Pinned', 'Zeta', 'No project', 'alpha'])
})

it('shows one flat list with no headings for None', () => {
	const list = [view('a', 3, 3, { pinned: true }), view('b', 2, 2)]
	const sections = recentSections(list, now, { ...DEFAULT_SIDEBAR_VIEW, groupBy: 'none' })
	expect(sections).toHaveLength(1)
	expect(sections[0]?.label).toBe('')
	expect(sections[0]?.rows.map((r) => r.title)).toEqual(['a', 'b'])
})
