import { describe, expect, it } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import { deleteManyBody, deleteManyResult, deleteManyTitle } from './archived-delete.js'

const row = (projectId: string) => ({ id: projectId, projectId }) as unknown as ConversationView
const projects = [
	{ id: 'repo' },
	{ id: 'chat', isChat: true as const },
	{ id: 'scratch', scratch: true as const },
]

describe('the question before several archived conversations are deleted', () => {
	it('says how many, that it cannot be undone and that unsent words go too', () => {
		expect(deleteManyTitle(1)).toBe('Delete 1 archived conversation?')
		expect(deleteManyTitle(3)).toBe('Delete 3 archived conversations?')
		const body = deleteManyBody([row('repo'), row('repo')], 0, projects)
		expect(body).toContain(
			'They will be deleted from this computer for good. This cannot be undone.',
		)
		expect(body).toContain('Conversations that are not archived stay.')
		expect(body).toContain('Anything written in them and not sent is deleted too.')
		expect(body).toContain('Files in your projects are not touched')
		expect(body).not.toContain('without a project')
		expect(body).not.toContain('cannot be deleted here')
	})

	it('says that the files of a conversation without a project go with it', () => {
		for (const owner of ['chat', 'scratch', 'gone']) {
			const body = deleteManyBody([row(owner)], 0, projects)
			expect(body).toContain('Working files Namzu made')
			expect(body).not.toContain('Files in your projects')
		}
	})

	it('counts the chosen ones that stay, and the ones that could not be deleted', () => {
		expect(deleteManyBody([row('repo')], 1, projects)).toContain(
			'1 more cannot be deleted here and stays.',
		)
		expect(deleteManyBody([row('repo')], 2, projects)).toContain(
			'2 more cannot be deleted here and stay.',
		)
		expect(deleteManyResult(2, 0)).toBe('Deleted 2 conversations.')
		expect(deleteManyResult(1, 2)).toBe('Deleted 1 conversation, 2 could not be deleted.')
	})
})
