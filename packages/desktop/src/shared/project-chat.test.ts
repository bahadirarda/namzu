import { describe, expect, it } from 'vitest'
import { projectChatNeedsName, projectChatTitle } from './project-chat.js'

describe('projectChatTitle', () => {
	it('is the project name for a project and Overview for a folder', () => {
		expect(projectChatTitle({ kind: 'project', name: 'Garden' })).toBe('Garden')
		expect(projectChatTitle({ kind: 'folder', name: 'site' })).toBe('Overview')
		expect(projectChatTitle({ name: 'site' })).toBe('Overview')
	})
})

describe('projectChatNeedsName', () => {
	const project = { kind: 'project' as const, name: 'Garden' }
	it('renames only a chat that still has the old title', () => {
		expect(projectChatNeedsName(project, { title: 'Overview', overview: true })).toBe(true)
		expect(projectChatNeedsName(project, { title: 'Weeding plan', overview: true })).toBe(false)
		expect(projectChatNeedsName(project, { title: 'Garden', overview: true })).toBe(false)
	})
	it('leaves a folder and an ordinary conversation alone', () => {
		expect(
			projectChatNeedsName({ kind: 'folder', name: 'site' }, { title: 'Overview', overview: true }),
		).toBe(false)
		expect(projectChatNeedsName(project, { title: 'Overview' })).toBe(false)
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
