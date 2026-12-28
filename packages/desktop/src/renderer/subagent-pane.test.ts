import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { AgentTranscriptPage } from '../shared/protocol.js'
import { SubagentChip } from './subagent-chip.js'
import { SubagentPaneView } from './subagent-pane.js'

/** Set to draw what a closed row holds, as a click on it would. */
const folds = vi.hoisted(() => ({ opened: false }))
vi.mock('./ui/collapsible.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./ui/collapsible.js')>()
	return {
		...actual,
		CollapsiblePanel: (props: ComponentProps<typeof actual.CollapsiblePanel>) =>
			folds.opened
				? createElement('div', {}, props.children)
				: createElement(actual.CollapsiblePanel, props),
	}
})

function opened(draw: () => string): string {
	folds.opened = true
	try {
		return draw()
	} finally {
		folds.opened = false
	}
}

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
	options: { canSend?: boolean; queued?: string[]; choices?: boolean; ofThread?: boolean } = {},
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
			...(options.ofThread ? { ofThread: true } : {}),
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

// .changeset/first-message-stays-put.md: a thread's instructions are one closed line, not your message.
it('draws a thread’s task as one closed line that opens to the task alone', () => {
	const whole =
		'You are a thread of the project "Garden". The project chat started you.\n\n<thread-task>\nWater the beds.\n</thread-task>\n\nUse send_message and task_list.'
	const draw = () => render(page({ task: whole, threadTask: 'Water the beds.' }))
	const closed = draw()
	expect(closed).toContain('data-thread-task')
	expect(closed).toContain('>Instructions from the project chat<')
	expect(closed).toContain('aria-expanded="false"')
	expect(closed).not.toContain('Water the beds.')
	expect(closed).not.toContain('subagent-pane-task')
	const html = opened(draw)
	expect(html).toContain('Water the beds.')
	expect(html).not.toContain('send_message')
	expect(html).not.toContain('The project chat started you')
})

it('says a thread’s line holds the full instructions when the task was never marked', () => {
	const whole = 'You are a thread of the project "Garden". Water the beds.'
	const draw = () => render(page({ task: whole }), { ofThread: true })
	expect(draw()).toContain('>Full instructions from the project chat<')
	expect(draw()).not.toContain('Water the beds.')
	expect(opened(draw)).toContain('Water the beds.')
})

it('draws an ordinary agent’s task as it is, with no label or control', () => {
	const html = render(page())
	expect(html).toContain('Summarise the working folder')
	expect(html).not.toContain('from the project chat')
	expect(html).not.toContain('data-thread-task')
})

it('offers Copy under a message of the person’s only where the saved page holds all of it', () => {
	const copies = (text: string) =>
		render(
			page({
				task: 'Another task',
				messages: [{ role: 'user', text, messageId: 'u1' }],
			}),
		).includes('aria-label="Copy message"')
	expect(copies('And the hidden files?')).toBe(true)
	expect(copies('x'.repeat(3_999))).toBe(true)
	// A page keeps the first 4,000 characters of a message: this one may be only its start.
	expect(copies('x'.repeat(4_000))).toBe(false)
})
