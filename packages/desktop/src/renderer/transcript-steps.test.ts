import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AcpSessionUpdate, ToolCallView } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { setTranscriptDetail } from './transcript-detail.js'
import { ToolTranscriptRow } from './tool-transcript-row.js'
import { foldParts } from './transcript-motion.js'
import { Transcript } from './transcript.js'
import { turnAttention } from './turn-attention.js'
import { workDisclosureKey } from './workspace-presentation.js'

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

describe('a failure nothing can be shown to have made good', () => {
	const asked = (
		thread: ThreadState,
		id: string,
		input: Record<string, unknown> | undefined,
		status: 'completed' | 'failed',
	): ThreadState => {
		const view: ToolCallView = { kind: 'generic', label: 'report' }
		const title = 'mcp__docs__update'
		return update(
			update(thread, {
				kind: 'tool_call',
				toolCallId: id,
				title,
				status: 'pending',
				view,
				...(input ? { input } : {}),
			}),
			{ kind: 'tool_call', toolCallId: id, title, status, view },
		)
	}
	const failedActions = (thread: ThreadState) =>
		turnAttention(thread, thread.timeline).failedActions

	it('goes by everything a connected server’s tool was asked', () => {
		const first = asked(begin(), 'a', { file: 'a' }, 'failed')
		expect(failedActions(asked(first, 'b', { file: 'b' }, 'completed'))).toBe(1)
		expect(failedActions(asked(first, 'b', { file: 'a' }, 'completed'))).toBe(0)
	})

	it('stays counted when the arguments were cut, hidden or never sent', () => {
		for (const input of [{ body: 'long…' }, { key: '[REDACTED:json-secret-field]' }, undefined]) {
			const thread = asked(asked(begin(), 'a', input, 'failed'), 'b', input, 'completed')
			expect(failedActions(thread)).toBe(1)
		}
	})

	it('is not made good by the same command only started in the background', () => {
		const view: ToolCallView = {
			kind: 'generic',
			label: 'pnpm test',
			facts: { kind: 'command', command: 'pnpm test', background: true, jobId: 'j' },
		}
		const thread = act(act(begin(), 'a', 'bash', shell('pnpm test'), 'failed'), 'b', 'bash', view)
		expect(turnAttention(thread, thread.timeline).failedCommands).toBe(1)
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

	it('shows the chevron without a pointer and cuts long words with an ellipsis', () => {
		const motion = css('transcript-motion.css')
		expect(motion).not.toMatch(/\.disclosure-chevron \{[^}]*opacity: 0/)
		expect(motion).not.toContain('.tool.failed .tool-label')
		expect(motion).not.toContain('data-cut')
		expect(motion).toMatch(/text-overflow: ellipsis/)
	})
})

describe('one thing said once', () => {
	const read: ToolCallView = { kind: 'generic', label: 'Read notes.txt' }
	const lines = (html: string) => html.match(/class="activity-trigger"/g)?.length ?? 0

	it("draws a finished reply's one action as the line itself", () => {
		const thread = finished(act(begin(), 'a', 'bash', shell('ls')))
		const html = page(thread)
		expect(html).toContain('turn-activity-lone')
		expect(lines(html)).toBe(0)
		expect(html.match(/class="tool-trigger/g)).toHaveLength(1)
		expect(html).toContain('Took 8s">')
	})

	it('puts no line over a single running step, and keeps one for two actions and a stopped reply', () => {
		const one = act(begin(), 'a', 'read', read)
		expect(lines(page(one))).toBe(0)
		expect(page(one)).toContain('turn-activity-lone')
		expect(page(finished(act(one, 'b', 'bash', shell('ls'))))).not.toContain('turn-activity-lone')
		const stopped = applyEvent(update(one, { kind: 'turn_ended', stopReason: 'cancelled' }, 9000), {
			kind: 'state',
			sessionId: 's',
			running: false,
			queued: [],
		})
		expect(page(stopped)).not.toContain('turn-activity-lone')
		expect(lines(page(stopped))).toBe(1)
	})

	it('draws a thought only in the Everything view, a lone one straight under its line', () => {
		let thread = update(
			begin(),
			{ kind: 'agent_thought_chunk', text: 'Look first.', messageId: 'r' },
			2000,
		)
		thread = finished(
			update(thread, { kind: 'agent_thought', messageId: 'r', status: 'completed' }, 5000),
		)
		expect(page(thread)).not.toContain('Look first.')
		setTranscriptDetail('everything')
		try {
			const html = page(thread)
			expect(html).toContain('data-lone-thought="true"')
			expect(html).toContain('Look first.')
			expect(html).not.toContain('reasoning-head')
		} finally {
			setTranscriptDetail('commands')
		}
	})
})

describe('an opened group of steps', () => {
	it('is one card, with rings and dividers from the theme', () => {
		const two = act(act(begin(), 'a', 'bash', shell('ls')), 'b', 'bash', shell('pwd'))
		expect(page(finished(two))).toContain('data-card="true"')
		expect(page(finished(act(begin(), 'a', 'bash', shell('ls'))))).not.toContain('data-card')
		const motion = css('transcript-motion.css')
		expect(motion).toContain('box-shadow: inset 0 0 0 1px var(--turn-edge)')
		expect(motion).toContain('border: 1px solid CanvasText')
		expect(css('tool-output.css')).toContain('background: var(--muted);')
	})
})

describe('the reply’s rows around its one action, a correction and a wake-up', () => {
	const drawn = (thread: ThreadState, props: Record<string, unknown> = {}) =>
		renderToStaticMarkup(createElement(Transcript, { thread, ...props }))
	const actions = {
		renderMessageAction: () => createElement('button', { type: 'button' }, 'Copy'),
	}
	const footers = (html: string) =>
		html.match(/class="message-footer" data-footer-side="start"/g)?.length ?? 0

	it('does not open the one action because its work line was open', () => {
		const thread = finished(act(begin(), 'a', 'bash', shell('ls')))
		const line = workDisclosureKey(1, 'tool-1:a') as string
		const step = workDisclosureKey(1, 'step:tool-1:a') as string
		const row = (choices: Record<string, boolean>) =>
			drawn(thread, { workDisclosures: choices, onWorkDisclosureChange: () => {} })
		expect(row({ [line]: true })).toContain('aria-expanded="false"')
		expect(row({ [step]: true })).toContain('aria-expanded="true"')
	})

	it('says the counts of an edit that stands as its own line', () => {
		const edit: ToolCallView = { kind: 'diff', path: 'a.ts', before: 'a\nb\n', after: 'c\n' }
		const thread = finished(act(begin(), 'a', 'edit', edit))
		expect(drawn(thread, { onOpenChangedFile: () => {}, onOpenTurnChanges: () => {} })).toContain(
			'aria-label="Edited a.ts. 1 line added. 2 lines removed"',
		)
	})

	it('gives the part before a delivered correction its action row while the turn runs', () => {
		let thread = update(begin(), { kind: 'agent_message_chunk', text: 'First.', messageId: 'a' })
		thread = update(thread, {
			kind: 'agent_message',
			status: 'completed',
			messageId: 'a',
			stopReason: 'end_turn',
		} as AcpSessionUpdate)
		for (const status of ['pending', 'delivered'] as const)
			thread = applyEvent(thread, {
				kind: 'live-input',
				sessionId: 's',
				inputId: 'i',
				prompt: 'The other one',
				status,
			})
		thread = update(thread, { kind: 'agent_message_chunk', text: 'Second.', messageId: 'b' })
		expect(footers(drawn(thread, actions))).toBe(1)
		const ended = applyEvent(update(thread, { kind: 'turn_ended', stopReason: 'end_turn' }, 9000), {
			kind: 'state',
			sessionId: 's',
			running: false,
			queued: [],
		})
		expect(footers(drawn(ended, actions))).toBe(2)
	})

	it('keeps a reply a wake-up joined busy and without its row while the new turn runs', () => {
		const first = finished(begin())
		let thread = applyEvent(first, {
			kind: 'prompt',
			sessionId: 's',
			prompt: '',
			wake: true,
			at: 10_000,
		})
		thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: true, queued: [] })
		thread = update(thread, { kind: 'agent_message_chunk', text: 'It ended.', messageId: 'w' })
		const html = drawn(thread, actions)
		expect(html).toContain('aria-busy="true"')
		expect(footers(html)).toBe(0)
	})
})
