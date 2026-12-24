import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AcpSessionUpdate, ToolCallView } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { ToolTranscriptRow } from './tool-transcript-row.js'
import { foldParts } from './transcript-motion.js'
import { Transcript } from './transcript.js'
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
function finished(thread: ThreadState): ThreadState {
	const answered = update(
		thread,
		{ kind: 'agent_message_chunk', text: 'Done.', messageId: 'a' },
		8000,
	)
	return applyEvent(update(answered, { kind: 'turn_ended', stopReason: 'end_turn' }, 9000), {
		kind: 'state',
		sessionId: 's',
		running: false,
		queued: [],
	})
}
const page = (thread: ThreadState) => renderToStaticMarkup(createElement(Transcript, { thread }))
const css = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8')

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

describe('the closed lines of steps', () => {
	it('writes the removed lines beside the added ones and says both', () => {
		const edit: ToolCallView = { kind: 'diff', path: 'a.ts', before: 'a\nb\n', after: 'c\n' }
		const thread = finished(act(act(begin(), 'a', 'edit', edit), 'b', 'bash', shell('ls')))
		expect(foldParts(thread, 1)).toMatchObject({ added: 1, removed: 2 })
		const html = page(thread)
		expect(html).toContain('data-tone="removed">−2<')
		expect(html).toMatch(/aria-label="[^"]*1 line added\. 2 lines removed/)
	})

	it('leaves a zero side out', () => {
		const made: ToolCallView = { kind: 'diff', path: 'a.ts', before: '', after: 'c\n' }
		const thread = finished(act(act(begin(), 'a', 'write', made), 'b', 'bash', shell('ls')))
		expect(page(thread)).not.toContain('data-tone="removed"')
	})

	it('puts how a step ended after its words and before the chevron', () => {
		const view: ToolCallView = { kind: 'generic', label: 'Look it up' }
		let thread = update(begin(), {
			kind: 'tool_call',
			toolCallId: 'a',
			title: 'lookup',
			status: 'pending',
			view,
		})
		thread = update(thread, {
			kind: 'tool_call',
			toolCallId: 'a',
			title: 'lookup',
			status: 'failed',
			view: { kind: 'generic', label: 'Nothing there' },
		})
		const html = renderToStaticMarkup(createElement(ToolTranscriptRow, { thread, id: '1:a' }))
		const status = html.indexOf('tool-status">Failed<')
		expect(status).toBeGreaterThan(0)
		expect(status).toBeLessThan(html.indexOf('disclosure-chevron'))
	})

	it('shows the chevron without a pointer and fades only words that are cut', () => {
		const motion = css('transcript-motion.css')
		expect(motion).not.toMatch(/\.disclosure-chevron \{[^}]*opacity: 0/)
		expect(motion).not.toContain('.tool.failed .tool-label')
		expect(motion).toContain('.transcript-phase-label[data-cut]:dir(rtl)')
	})
})
