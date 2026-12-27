import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationView, ProjectView } from '../shared/protocol.js'
import type { SidebarArrangement } from '../shared/sidebar-arrangement.js'
import { DEFAULT_SIDEBAR_VIEW, type SidebarView } from '../shared/sidebar-sections.js'
import { arrangeSidebar, useSidebarArrangement } from './sidebar-arrangement-store.js'
import { Sidebar } from './sidebar.js'

// What the sidebar gives its ordering and its "Group and sort" menu is taken and called here, on the
// rows it would draw.
const taken = vi.hoisted(() => ({
	move: new Map<string, (moved: string, target: string, after: boolean) => void>(),
	sort: undefined as undefined | ((view: unknown) => void),
}))
vi.mock('./sidebar-reorder.js', () => ({
	useReorder: (
		list: string,
		_rows: unknown,
		move: (moved: string, target: string, after: boolean) => void,
	) => {
		taken.move.set(list, move)
		return () => undefined
	},
}))
vi.mock('./sidebar-group-sort.js', () => ({
	SidebarGroupSortMenu: (props: { onViewChange?: (view: unknown) => void }) => {
		taken.sort = props.onViewChange
		return null
	},
}))

const project = (id: string): ProjectView => ({
	id,
	name: id,
	path: `/${id}`,
	trusted: true,
	status: 'ready',
})
const conversation = (id: string, pinned: boolean): ConversationView => ({
	id,
	projectId: 'x',
	title: id,
	updatedAt: '2026-10-04T00:00:00.000Z',
	...(pinned ? { pinned: true as const } : {}),
})

beforeEach(() => {
	vi.stubGlobal('window', {})
})
afterEach(() => {
	taken.move.clear()
	taken.sort = undefined
	vi.unstubAllGlobals()
})

function sidebar(
	saved: SidebarArrangement,
	options: { view?: SidebarView; onViewChange?: (view: SidebarView) => void } = {},
) {
	arrangeSidebar(() => saved)
	renderToStaticMarkup(
		createElement(Sidebar, {
			projects: [project('x'), project('y'), project('z')],
			// `gone` is pinned nowhere any more; `later` is pinned and not listed yet.
			conversations: [
				conversation('a', true),
				conversation('b', true),
				conversation('gone', false),
			],
			view: options.view ?? DEFAULT_SIDEBAR_VIEW,
			onViewChange: options.onViewChange ?? vi.fn(),
			projectId: 'x',
			sessionId: '',
			conversationCollection: 'recents',
			threads: {},
			open: true,
			opening: false,
			onClose: vi.fn(),
			onSearch: vi.fn(),
			collapsed: false,
			onNewConversation: vi.fn(),
			onProject: vi.fn(),
			onConversation: vi.fn(),
		}),
	)
	/** The arrangement as it stands after what the case did. */
	return () => {
		let now: SidebarArrangement | undefined
		renderToStaticMarkup(
			createElement(() => {
				now = useSidebarArrangement()
				return null
			}),
		)
		return now as SidebarArrangement
	}
}

const none: SidebarArrangement = { pinned: [], projects: [], sections: [] }

describe('the order a person gives by hand', () => {
	it('keeps the place of a pinned row not listed now, and gives up that of an unpinned one', () => {
		const now = sidebar({ ...none, pinned: ['a', 'later', 'gone', 'b'] })
		taken.move.get('pinned')?.('b', 'a', false)
		expect(now().pinned).toEqual(['b', 'a', 'later'])
	})

	it('moves a project without moving the ones listed in a section', () => {
		const now = sidebar({
			...none,
			projects: ['x', 'y', 'z'],
			sections: [{ id: 's', name: 'S', conversations: [], projects: ['y'] }],
		})
		taken.move.get('projects')?.('z', 'x', false)
		expect(now().projects.filter((id) => id !== 'y')).toEqual(['z', 'x'])
		expect(now().projects).toContain('y')
		expect(now().sections[0]?.projects).toEqual(['y'])
	})

	it('is replaced for projects by choosing Name, and kept by every other choice', () => {
		const saved = { ...none, pinned: ['b', 'a'], projects: ['z', 'x'] }
		const onViewChange = vi.fn()
		const byUpdated = { ...DEFAULT_SIDEBAR_VIEW, sortBy: 'updated' as const }
		const now = sidebar(saved, { view: byUpdated, onViewChange })
		taken.sort?.({ ...byUpdated, showEmptyFolders: !byUpdated.showEmptyFolders })
		expect(now().projects).toEqual(['z', 'x'])
		taken.sort?.({ ...byUpdated, sortBy: 'name' })
		expect(now().projects).toEqual([])
		expect(now().pinned).toEqual(['b', 'a'])
		expect(onViewChange).toHaveBeenCalledTimes(2)
	})
})
