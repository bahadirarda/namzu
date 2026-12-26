import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { ProjectView } from '../shared/protocol.js'
import { DEFAULT_SIDEBAR_VIEW } from '../shared/sidebar-sections.js'
import { setOverviewOn } from './overview-setting.js'
import { Sidebar } from './sidebar.js'

const view = (id: string, name: string, kind?: 'project' | 'folder'): ProjectView => ({
	id,
	path: `/work/${id}`,
	name,
	trusted: true,
	status: 'ready',
	...(kind ? { kind } : {}),
})

const markup = (projects: ProjectView[], extra: Record<string, unknown> = {}) =>
	renderToStaticMarkup(
		createElement(Sidebar, {
			projects,
			conversations: [],
			projectId: '',
			sessionId: '',
			conversationCollection: 'projects',
			threads: {},
			open: false,
			opening: false,
			onClose: () => {},
			onSearch: () => {},
			collapsed: false,
			onCreateProject: () => {},
			onNewConversation: () => {},
			onProject: () => {},
			onConversation: () => {},
			...extra,
		}),
	)

const section = (html: string, label: string) =>
	html.split('<section aria-label="').find((part) => part.startsWith(`${label}"`)) ?? ''

// .changeset/desktop-one-project-list.md: one list; the separate Folders section is gone.
it('lists a project made in the app and a plain folder together under Projects', () => {
	const html = markup([
		view('a', 'Trip', 'project'),
		view('b', 'Ledger'),
		view('c', 'Site', 'folder'),
	])
	const projects = section(html, 'Projects')
	for (const id of ['a', 'b', 'c']) expect(projects).toContain(`data-project-group="${id}"`)
	expect(section(html, 'Folders')).toBe('')
	// One button makes a project; there is no second one that only picks a folder.
	expect(projects).toContain('sidebar-add-project')
	expect(html).not.toContain('sidebar-open-project')
})

it('draws the project icon on a tile, and a folder with the folder glyph', () => {
	const only = (project: ProjectView, extra: Record<string, unknown> = {}) =>
		section(markup([project], extra), 'Projects')
	const made = only(view('a', 'Trip', 'project'))
	expect(made).toContain('data-sidebar-project-tile')
	expect(made).not.toContain('sidebar-project-folder')
	const folder = only(view('b', 'Ledger'))
	expect(folder).toContain('sidebar-project-folder')
	expect(folder).not.toContain('data-sidebar-project-tile')
	// A folder someone gave an icon is drawn with it.
	const iconed = only(view('b', 'Ledger'), {
		projectIcons: new Map([['b', { name: 'bolt', color: 'orange' }]]),
	})
	expect(iconed).toContain('data-sidebar-project-tile')
})

it('keeps a project row from carrying the conversation row marker', () => {
	const html = markup([view('a', 'Trip', 'project')])
	expect(html).not.toContain('data-thread-item')
})

it('says so when there is no project yet, and not once there is a folder', () => {
	const empty = section(markup([], { projectsLoaded: true }), 'Projects')
	expect(empty).toContain('data-sidebar-projects-empty')
	expect(section(markup([view('b', 'Ledger')]), 'Projects')).not.toContain(
		'data-sidebar-projects-empty',
	)
})

it('keeps the chat of a project in its list while the Overview is off, so it stays reachable', () => {
	setOverviewOn(false)
	const html = markup([view('a', 'Trip', 'project')], {
		conversations: [
			{
				id: 's1',
				projectId: 'a',
				title: 'Trip',
				updatedAt: '2026-01-01T00:00:00.000Z',
				overview: true,
			},
		],
		initialExpandedProjects: ['a'],
	})
	expect(section(html, 'Projects')).toContain('Trip')
	expect(section(html, 'Projects')).toContain('data-thread-item')
})

it('keeps the chat of a project out of its list while the Overview is on', () => {
	setOverviewOn(true)
	const html = markup([view('a', 'Trip', 'project')], {
		conversations: [
			{
				id: 's1',
				projectId: 'a',
				title: 'Trip',
				updatedAt: '2026-01-01T00:00:00.000Z',
				overview: true,
			},
		],
		initialExpandedProjects: ['a'],
	})
	expect(section(html, 'Projects')).not.toContain('data-thread-item')
})

it('lists pinned conversations once, in their own group above Projects, in every grouping', () => {
	const row = (id: string, pinned?: true) => ({
		id,
		projectId: 'a',
		title: `Title ${id}`,
		updatedAt: '2026-01-01T00:00:00.000Z',
		...(pinned ? { pinned } : {}),
	})
	for (const groupBy of ['date', 'folder', 'none']) {
		const html = markup([view('a', 'Trip', 'project')], {
			conversations: [row('kept', true), row('plain')],
			initialExpandedProjects: ['a'],
			view: { ...DEFAULT_SIDEBAR_VIEW, groupBy },
		})
		const pinned = html.indexOf('aria-label="Pinned conversations"')
		expect(pinned, groupBy).toBeGreaterThanOrEqual(0)
		expect(pinned, groupBy).toBeLessThan(html.indexOf('<section aria-label="Projects"'))
		expect(html.match(/data-session-id="kept"/g), groupBy).toHaveLength(1)
		const above = html.slice(pinned, html.indexOf('<section aria-label="Projects"'))
		expect(above, groupBy).toContain('data-session-id="kept"')
		expect(above, groupBy).not.toContain('data-session-id="plain"')
	}
	expect(markup([view('a', 'Trip', 'project')], { conversations: [row('plain')] })).not.toContain(
		'Pinned conversations',
	)
})
