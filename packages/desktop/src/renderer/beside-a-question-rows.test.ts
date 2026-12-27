import type { ToolCallView } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import type { PermissionView } from '../shared/protocol.js'
import { publicFacts } from '../shared/tool-facts.js'
import { approvalDetails, buildApprovalCard } from './approval-card-model.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'

/** What a person reads about the calls that tidy the list, offer a task or leave a question. */

const names = new Map([['c-7f31', 'Release plan']])
const archive: PermissionView = {
	id: 'r',
	sessionId: 's',
	projectId: 'p',
	calls: [
		{
			id: 'c',
			name: 'archive_conversation',
			input: { conversation_id: 'c-7f31' },
			isDestructive: false,
		},
	],
}

describe('an approval about a conversation', () => {
	it('says which by its title, on the card and in the details', () => {
		const card = buildApprovalCard(archive, names)
		expect(card.title).toBe('Allow Namzu to archive a conversation?')
		expect(JSON.stringify(card)).toContain('Release plan')
		expect(JSON.stringify(card)).not.toContain('c-7f31')
		expect(approvalDetails(archive.calls, names)[0]?.entries).toContainEqual({
			label: 'Conversation',
			value: 'Release plan',
		})
	})

	it('keeps the id where no title is known, rather than naming nothing', () => {
		expect(JSON.stringify(buildApprovalCard(archive, new Map()))).toContain('c-7f31')
	})
})

function row(
	title: string,
	label: string,
	status: 'completed' | 'failed' | 'pending',
): string | undefined {
	const view: ToolCallView = { kind: 'generic', label }
	let thread: ThreadState = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 'session',
		prompt: 'Tidy',
	})
	thread = applyEvent(thread, { kind: 'state', sessionId: 'session', running: true, queued: [] })
	thread = applyEvent(thread, {
		kind: 'update',
		sessionId: 'session',
		projectId: 'project',
		update: { kind: 'tool_call', toolCallId: 'call', title, status, view },
	})
	return toolTranscriptPresentation(thread, '1:call')?.label
}

describe('the row of such a call', () => {
	it('does not read as done when it did not go through', () => {
		const failed = row('archive_conversation', 'Archive “x”', 'failed')
		expect(failed).toMatch(/^Couldn’t finish /)
		expect(failed).not.toContain('Archived')
		expect(row('archive_conversation', 'Archive “x”', 'completed')).toBe('Archived conversation')
	})

	it('says an unpin as one, and which pane it opened', () => {
		expect(row('pin_conversation', 'Unpin “x”', 'completed')).toBe('Unpinned conversation')
		expect(row('pin_conversation', 'Pin “x”', 'completed')).toBe('Pinned conversation')
		expect(row('open_beside', 'Open changes', 'completed')).toBe('Opened changes')
		expect(row('open_beside', 'Open terminal', 'pending')).toBe('Opening terminal')
	})
})

describe('what a window is handed of a call’s facts', () => {
	it('takes questions, suggestions and withdrawals, and drops half of one', () => {
		const asked = { kind: 'async_questions', questions: [{ title: 'By when?', options: ['Now'] }] }
		expect(publicFacts(asked)).toEqual(asked)
		expect(publicFacts({ kind: 'async_questions', questions: [] })).toBeUndefined()
		expect(
			publicFacts({ kind: 'async_questions', questions: [{ title: 'x', options: [1] }] }),
		).toBeUndefined()
		const task = { kind: 'task_suggestion', taskId: 't', title: 'a', tldr: 'b', prompt: 'c' }
		expect(publicFacts(task)).toEqual(task)
		expect(publicFacts({ ...task, prompt: '' })).toBeUndefined()
		expect(publicFacts({ ...task, prompt: 'x'.repeat(32_001) })).toBeUndefined()
		expect(publicFacts({ kind: 'task_withdrawn', taskId: 't' })).toEqual({
			kind: 'task_withdrawn',
			taskId: 't',
		})
	})
})
