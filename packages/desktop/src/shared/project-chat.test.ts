import { describe, expect, it } from 'vitest'
import { projectChatNeedsName, projectChatTitle } from './project-chat.js'

describe('projectChatTitle', () => {
	// A folder added by the person is a project like any other: .changeset/desktop-one-project-list.md.
	it('is the name of the project, a folder included', () => {
		expect(projectChatTitle({ kind: 'project', name: 'Garden' })).toBe('Garden')
		expect(projectChatTitle({ kind: 'folder', name: 'site' })).toBe('site')
		expect(projectChatTitle({ name: 'site' })).toBe('site')
	})
})

describe('projectChatNeedsName', () => {
	const project = { kind: 'project' as const, name: 'Garden' }
	it('renames only a chat that still has the old title', () => {
		expect(projectChatNeedsName(project, { title: 'Overview', overview: true })).toBe(true)
		expect(projectChatNeedsName(project, { title: 'Weeding plan', overview: true })).toBe(false)
		expect(projectChatNeedsName(project, { title: 'Garden', overview: true })).toBe(false)
	})
	it('renames the chat of a folder too, and leaves an ordinary conversation alone', () => {
		const folder = { kind: 'folder' as const, name: 'site' }
		expect(projectChatNeedsName(folder, { title: 'Overview', overview: true })).toBe(true)
		expect(projectChatNeedsName(folder, { title: 'Release notes', overview: true })).toBe(false)
		expect(projectChatNeedsName(project, { title: 'Overview' })).toBe(false)
		expect(projectChatNeedsName(folder, { title: 'Overview' })).toBe(false)
	})
	it('does not rename to the same word', () => {
		expect(
			projectChatNeedsName(
				{ kind: 'project', name: 'Overview' },
				{ title: 'Overview', overview: true },
			),
		).toBe(false)
	})
})
