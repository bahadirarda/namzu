import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { PalSidebarSection } from './pals-page.js'
import { Sidebar } from './sidebar.js'

const sidebar = (projectsLoaded: boolean) =>
	renderToStaticMarkup(
		createElement(Sidebar, {
			projects: [],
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
			onNewConversation: () => {},
			onProject: () => {},
			onConversation: () => {},
			projectsLoaded,
		}),
	)

it('shows a quiet placeholder, not the empty-state hint, until the projects have loaded', () => {
	const loading = sidebar(false)
	expect(loading).toContain('sidebar-skeleton')
	expect(loading).not.toContain('Use + to add a project.')
	const loaded = sidebar(true)
	expect(loaded).toContain('Use + to add a project.')
	expect(loaded).not.toContain('sidebar-skeleton')
})

it('lists no project’s own chat on the first frame, before the settings have been read', () => {
	const markup = renderToStaticMarkup(
		createElement(Sidebar, {
			projects: [{ id: 'p', path: '/work/p', name: 'shop', trusted: true, status: 'ready' }],
			conversations: [
				{
					id: 'own',
					projectId: 'p',
					title: 'Own chat words',
					updatedAt: '2026-10-02T00:00:00.000Z',
					overview: true,
				},
				{
					id: 'other',
					projectId: 'p',
					title: 'Other words',
					updatedAt: '2026-10-01T00:00:00.000Z',
				},
			],
			projectId: '',
			sessionId: '',
			conversationCollection: 'projects',
			threads: {},
			open: false,
			opening: false,
			onClose: () => {},
			onSearch: () => {},
			collapsed: false,
			onNewConversation: () => {},
			onProject: () => {},
			onConversation: () => {},
			projectsLoaded: true,
		}),
	)
	expect(markup).toContain('Other words')
	expect(markup).not.toContain('Own chat words')
})

it('never writes "Loading…" next to an empty-state sentence in the Pals list', () => {
	const markup = renderToStaticMarkup(
		createElement(PalSidebarSection, {
			pals: [],
			unreadIds: new Set<string>(),
			creating: false,
			loading: true,
			onCreate: () => {},
			onOpen: () => {},
		}),
	)
	expect(markup).toContain('sidebar-section-skeleton')
	expect(markup).not.toContain('Loading…')
	expect(markup).not.toContain('Create your first Pal')
	// Loading sits directly under New conversation with no heading, like three Pals or fewer.
	expect(markup).not.toContain('<h2')
})
