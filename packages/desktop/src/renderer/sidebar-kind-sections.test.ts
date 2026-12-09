import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { ProjectView } from '../shared/protocol.js'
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
			onOpenProject: () => {},
			onCreateProject: () => {},
			onNewConversation: () => {},
			onProject: () => {},
			onConversation: () => {},
			...extra,
		}),
	)

const section = (html: string, label: string) =>
	html.split('<section aria-label="').find((part) => part.startsWith(`${label}"`)) ?? ''

it('lists a project made in the app under Projects and a plain folder under Folders', () => {
	const html = markup([
		view('a', 'Trip', 'project'),
		view('b', 'Ledger'),
		view('c', 'Site', 'folder'),
	])
	const projects = section(html, 'Projects')
	const folders = section(html, 'Folders')
	expect(projects).toContain('data-project-group="a"')
	expect(projects).not.toContain('data-project-group="b"')
	expect(folders).toContain('data-project-group="b"')
	expect(folders).toContain('data-project-group="c"')
	expect(folders).not.toContain('data-project-group="a"')
	// Only the Projects heading creates a project; only Folders picks an existing folder.
	expect(projects).toContain('sidebar-add-project')
	expect(projects).not.toContain('sidebar-open-project')
	expect(folders).toContain('sidebar-open-project')
})

it('draws the project icon on a tile, and a folder with the folder glyph', () => {
	const html = markup([view('a', 'Trip', 'project'), view('b', 'Ledger')], {
		projectIcons: new Map([['a', { name: 'bolt', color: 'orange' }]]),
	})
	expect(section(html, 'Projects')).toContain('data-sidebar-project-tile')
	expect(section(html, 'Folders')).not.toContain('data-sidebar-project-tile')
	expect(section(html, 'Folders')).toContain('sidebar-project-folder')
})

it('keeps a project row from carrying the conversation row marker', () => {
	const html = markup([view('a', 'Trip', 'project')])
	expect(html).not.toContain('data-thread-item')
})

it('says so when there is no project yet', () => {
	const html = markup([view('b', 'Ledger')])
	expect(section(html, 'Projects')).toContain('data-sidebar-projects-empty')
})
