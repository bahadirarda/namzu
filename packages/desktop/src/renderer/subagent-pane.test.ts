import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { AgentTranscriptPage } from '../shared/protocol.js'
import { SubagentChip } from './subagent-chip.js'
import { SubagentPaneView } from './subagent-pane.js'

const page = (over: Partial<AgentTranscriptPage> = {}): AgentTranscriptPage => ({
	messages: [{ role: 'assistant', text: 'The folder holds two files.', messageId: 'm1' }],
	running: false,
	task: 'Summarise the working folder',
	model: 'mock-model',
	stats: { toolCalls: 2, tokens: 41_200, durationMs: 11_000 },
	...over,
})

const render = (
	value: AgentTranscriptPage | undefined,
	options: { canSend?: boolean; queued?: string[]; choices?: boolean } = {},
) =>
	renderToStaticMarkup(
		createElement(SubagentPaneView, {
			title: 'Summarise the folder',
			pages: new Map(value ? [[0, value]] : []),
			error: false,
			queued: options.queued ?? [],
			cursor: 0,
			setCursor: () => {},
			canSend: options.canSend ?? true,
			submit: async () => {},
			close: () => {},
			back: () => {},
			onToggleExpanded: () => {},
			...(options.choices
				? {
						choices: [
							{ child: 'a', title: 'First', running: true },
							{ child: 'b', title: 'Second', running: false },
						],
						activeChild: 'a',
					}
				: {}),
		}),
	)

it('shows the header buttons, the task, the model and the footer of a finished agent without a box', () => {
	const html = render(page())
	for (const name of ['Back', 'Make wider', 'Close']) expect(html).toContain(`aria-label="${name}"`)
	expect(html).toContain('Summarise the working folder')
	expect(html).toContain('Model')
	expect(html).toContain('mock-model')
	expect(html).toContain('2 tool calls · 41.2K tokens · 11s')
	expect(html).not.toContain('Message this agent')
})

it('offers the message box while the agent works and not for a stopped or saved one', () => {
	const working = page({ running: true, status: 'working', startedAt: 0 })
	expect(render(working)).toContain('placeholder="Message this agent"')
	// The totals wait for the agent to finish.
	expect(render(working)).not.toContain('tool calls')
	expect(render(working, { canSend: false })).not.toContain('Message this agent')
	expect(render({ ...working, stoppedBy: 'user' })).not.toContain('Message this agent')
	expect(render({ ...working, replayed: true })).not.toContain('Message this agent')
})

it('says Stopped in the footer of an agent the person stopped', () => {
	expect(render(page({ stoppedBy: 'user', status: 'cancelled' }))).toContain('Stopped')
})

it('draws a message that is queued but not yet in the transcript with its mark', () => {
	const html = render(page({ running: true }), { queued: ['also check the tests'] })
	expect(html).toContain('also check the tests')
	expect(html).toContain('Queued')
})

it('turns the title into a switcher only when there are several agents', () => {
	expect(render(page())).not.toContain('aria-haspopup="true"')
	expect(render(page(), { choices: true })).toContain('aria-haspopup="true"')
})

it('puts the chip text above the composer, one open or a list of several', () => {
	const row = { status: 'working', running: true }
	const one = renderToStaticMarkup(
		createElement(SubagentChip, { agents: [{ ...row, sessionId: 'a' }], open: () => {} }),
	)
	expect(one).toContain('1 subagent working')
	const two = renderToStaticMarkup(
		createElement(SubagentChip, {
			agents: [
				{ ...row, sessionId: 'a' },
				{ ...row, sessionId: 'b' },
			],
			open: () => {},
		}),
	)
	expect(two).toContain('2 subagents working')
	expect(two).toContain('aria-haspopup="true"')
	expect(renderToStaticMarkup(createElement(SubagentChip, { agents: [], open: () => {} }))).toBe('')
})

it('shows a thread’s task alone under a plain label, with a control for the full brief', () => {
	const whole =
		'You are a thread of the project "Garden". The project chat started you.\n\n<thread-task>\nWater the beds.\n</thread-task>\n\nUse send_message and task_list.'
	const html = render(page({ task: whole, threadTask: 'Water the beds.' }))
	expect(html).toContain('Task from the project chat')
	expect(html).toContain('Water the beds.')
	expect(html).toContain('Show the full brief')
	expect(html).not.toContain('send_message')
	expect(html).not.toContain('The project chat started you')
})

it('draws an ordinary agent’s task as it is, with no label or control', () => {
	const html = render(page())
	expect(html).toContain('Summarise the working folder')
	expect(html).not.toContain('Task from the project chat')
	expect(html).not.toContain('Show the full brief')
})
