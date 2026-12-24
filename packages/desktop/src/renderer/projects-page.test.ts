import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ProjectView } from '../shared/protocol.js'
import {
	ProjectsPage,
	type ProjectsPageProps,
	lastActivityByProject,
	projectActivityLabel,
} from './projects-page.js'

const project = (id: string, name: string): ProjectView => ({
	id,
	path: `/p/${id}`,
	name,
	trusted: true,
	status: 'ready',
	kind: 'project',
})

const page = (over: Partial<ProjectsPageProps> = {}) =>
	renderToStaticMarkup(
		createElement(ProjectsPage, {
			projects: [],
			conversations: [],
			icons: new Map<string, never>(),
			pinned: new Set<string>(),
			now: Date.parse('2026-12-10T12:00:00Z'),
			onOpen: () => {},
			onCreate: () => {},
			menuActions: () => undefined,
			...over,
		}),
	)

describe('the Projects page', () => {
	it('says so, with the one New project button, when there is nothing yet', () => {
		const html = page()
		expect(html).toContain('data-projects-empty')
		expect(html).toContain('0 projects')
		expect(html.match(/data-projects-new/g)).toHaveLength(1)
		expect(html).not.toContain('projects-grid')
	})
	it('draws one card per project, pinned ones first, each with its name and when it was used', () => {
		const html = page({
			projects: [project('a', 'Alpha'), project('b', 'Beta'), project('c', 'Gamma')],
			pinned: new Set(['/p/c']),
			conversations: [
				{ projectId: 'a', updatedAt: '2026-12-10T11:58:00Z' },
				{ projectId: 'b', updatedAt: '2026-12-09T10:00:00Z' },
			],
		})
		expect(html).toContain('3 projects')
		const order = ['c', 'a', 'b'].map((id) => html.indexOf(`data-project-card="${id}"`))
		expect(order.every((i) => i >= 0)).toBe(true)
		expect([...order].sort((x, y) => x - y)).toEqual(order)
		expect(html).toContain('Just now')
		expect(html).toContain('Yesterday')
		// One word "conversation" (.changeset/one-word-conversation-desktop.md).
		expect(html).toContain('No conversations yet')
		expect(html).not.toContain('data-thread-item')
	})
	it('marks the pin state for a screen reader', () => {
		const html = page({
			projects: [project('a', 'Alpha'), project('b', 'Beta')],
			pinned: new Set(['/p/a']),
			onPin: () => {},
		})
		expect(html).toContain('aria-label="Unpin Alpha"')
		expect(html).toContain('aria-label="Pin Beta"')
	})
	it('offers the card menu only when the host gives actions', () => {
		const none = page({ projects: [project('a', 'Alpha')] })
		expect(none).not.toContain('Actions for Alpha')
		const some = page({
			projects: [project('a', 'Alpha')],
			menuActions: () => ({ onRemove: () => {} }),
		})
		expect(some).toContain('Actions for Alpha')
	})
})

describe('lastActivityByProject', () => {
	it('keeps the latest time per project and skips a broken date', () => {
		const out = lastActivityByProject([
			{ projectId: 'a', updatedAt: '2026-12-01T00:00:00Z' },
			{ projectId: 'a', updatedAt: '2026-12-05T00:00:00Z' },
			{ projectId: 'b', updatedAt: 'nonsense' },
		])
		expect(out.get('a')).toBe(Date.parse('2026-12-05T00:00:00Z'))
		expect(out.has('b')).toBe(false)
	})
	it('words a project with no activity', () => {
		expect(projectActivityLabel(undefined, 0)).toBe('No conversations yet')
	})
})
