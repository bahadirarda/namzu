import type { AcpSessionUpdate, ToolCallView } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { turnAttention } from './turn-attention.js'

function begin(): ThreadState {
	return applyEvent(
		applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go', at: 1000 }),
		{ kind: 'state', sessionId: 's', running: true, queued: [] },
	)
}
function update(thread: ThreadState, value: AcpSessionUpdate, at = 2000): ThreadState {
	return applyEvent(thread, { kind: 'update', sessionId: 's', projectId: 'p', update: value, at })
}
function act(
	thread: ThreadState,
	id: string,
	title: string,
	view: ToolCallView,
	status: 'completed' | 'failed' = 'completed',
): ThreadState {
	return update(
		update(thread, { kind: 'tool_call', toolCallId: id, title, status: 'pending', view }),
		{ kind: 'tool_call', toolCallId: id, title, status, view },
	)
}
const shell = (command: string): ToolCallView => ({ kind: 'terminal', command, output: 'o' })

describe('a failure that was later fixed', () => {
	it('is not counted once the same command completes later in the turn', () => {
		let thread = act(begin(), 'a', 'bash', shell('pnpm test'), 'failed')
		expect(turnAttention(thread, thread.timeline).failedCommands).toBe(1)
		thread = act(thread, 'b', 'bash', shell('pnpm test'))
		expect(turnAttention(thread, thread.timeline).failedCommands).toBe(0)
		// The line of one run of steps reads the success that came after it.
		expect(turnAttention(thread, thread.timeline.slice(0, 2)).failedCommands).toBe(0)
	})

	it('stays counted when only another command worked, or the same one worked before', () => {
		let thread = act(begin(), 'a', 'bash', shell('pnpm test'))
		thread = act(thread, 'b', 'bash', shell('pnpm test'), 'failed')
		thread = act(thread, 'c', 'bash', shell('pnpm lint'))
		expect(turnAttention(thread, thread.timeline).failedCommands).toBe(1)
	})

	it('goes by tool and file for an action', () => {
		const edit = (path: string): ToolCallView => ({ kind: 'diff', path, before: 'a', after: 'b' })
		let thread = act(begin(), 'a', 'edit', edit('a.ts'), 'failed')
		thread = act(thread, 'b', 'edit', edit('b.ts'))
		expect(turnAttention(thread, thread.timeline).failedActions).toBe(1)
		thread = act(thread, 'c', 'edit', edit('a.ts'))
		expect(turnAttention(thread, thread.timeline).failedActions).toBe(0)
	})
})
