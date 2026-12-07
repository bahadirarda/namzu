import {
	type Message,
	createAssistantMessage,
	createRuntimeContextMessage,
	createToolMessage,
	createUserMessage,
} from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { reminderKindOf } from '../frame.js'
import {
	HYPERMODE_REMINDER_EVERY,
	hypermodeReminders,
	hypermodeWorkflowNudge,
} from '../hypermode.js'

/**
 * What the model is told about the standing hypermode. The conversation is the
 * only record of what was said, so each case builds one.
 */

const ask = (messages: readonly Message[], on = true, toolListed = true) =>
	hypermodeReminders({ messages, on, toolListed })

/** The conversation after `reminders` were appended, as the kernel appends them. */
const withSaid = (messages: Message[], reminders: readonly string[]): Message[] => [
	...messages,
	...reminders.map((text) => createRuntimeContextMessage(text, 'reminder')),
]

const messagesAfter = (count: number): Message[] =>
	Array.from({ length: count }, (_, i) => [
		createUserMessage(`message ${i}`),
		createAssistantMessage('ok'),
	]).flat()

describe('what the model is told about the standing mode', () => {
	it('says it in full the first time, then stays quiet', () => {
		const first = ask([createUserMessage('go')])
		expect(first).toHaveLength(1)
		expect(first[0]).toContain('kind="hypermode-on" form="full"')
		expect(first[0]).toContain('Use the `workflow` tool on every substantive task')
		expect(first[0]).toContain('token cost is not a constraint')
		// A one-scope task is not an exception: the model starts a workflow with an independent check.
		expect(first[0]).toContain('including a one-scope task')
		expect(first[0]).toContain('two agents')
		expect(first[0]).toContain('Hypermode section')
		expect(first[0]).toContain('Solo only on conversational or trivial turns')
		const history = withSaid([createUserMessage('go')], first)
		expect(ask([...history, createAssistantMessage('ok'), createUserMessage('more')])).toEqual([])
	})

	it('puts the workflow guidance after the full text when the session can load it, and not after the sparse one', () => {
		const guidance = '# Writing a workflow script\n\nbody'
		const first = hypermodeReminders({
			messages: [createUserMessage('go')],
			on: true,
			toolListed: true,
			guidance,
		})
		expect(first[0]).toContain(guidance)
		expect(first[0]).toContain('Use the `workflow` tool on every substantive task')
		const history = withSaid([createUserMessage('go')], first)
		const later = [...history, ...messagesAfter(10), createUserMessage('more')]
		const sparse = hypermodeReminders({ messages: later, on: true, toolListed: true, guidance })
		expect(sparse[0]).toContain('form="sparse"')
		expect(sparse[0]).not.toContain(guidance)
		const without = hypermodeReminders({
			messages: [createUserMessage('go')],
			on: true,
			toolListed: false,
			guidance,
		})
		expect(without[0]).not.toContain(guidance)
	})

	it('repeats it sparsely once ten operator messages have passed', () => {
		const history = withSaid([createUserMessage('go')], ask([createUserMessage('go')]))
		expect(ask([...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY - 1)])).toEqual([])
		const [sparse] = ask([...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY)])
		expect(sparse).toContain('form="sparse"')
		expect(sparse).toContain('still on')
	})

	it('counts from the latest sparse reminder, not the first', () => {
		let history = withSaid([createUserMessage('go')], ask([createUserMessage('go')]))
		history = withSaid(
			[...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY)],
			ask([...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY)]),
		)
		expect(ask([...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY - 1)])).toEqual([])
		expect(ask([...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY)])).toHaveLength(1)
	})

	it('does not say the full text again in a resumed conversation', () => {
		// The history a resumed conversation loads holds what was said before.
		const resumed = withSaid(
			[...messagesAfter(3), createUserMessage('go')],
			ask([createUserMessage('go')]),
		)
		const afterResume = [...resumed, ...messagesAfter(2)]
		expect(ask(afterResume)).toEqual([])
	})

	it('does not count a hypermode reminder as an operator message', () => {
		const history = withSaid([createUserMessage('go')], ask([createUserMessage('go')]))
		expect(history.filter((m) => reminderKindOf(m) === 'hypermode-on')).toHaveLength(1)
		expect(ask([...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY - 1)])).toEqual([])
	})

	it('says once that it ended, and nothing if it was never on', () => {
		expect(ask([createUserMessage('go')], false)).toEqual([])
		const on = withSaid([createUserMessage('go')], ask([createUserMessage('go')]))
		const [exit] = ask([...on, createUserMessage('next')], false)
		expect(exit).toContain('kind="hypermode-exit"')
		expect(exit).toContain('Hypermode is off')
		const after = withSaid([...on, createUserMessage('next')], [exit as string])
		expect(ask([...after, createUserMessage('again')], false)).toEqual([])
	})

	it('says the full text again when the mode is turned back on', () => {
		const on = withSaid([createUserMessage('go')], ask([createUserMessage('go')]))
		const [exit] = ask([...on, createUserMessage('next')], false)
		const off = withSaid([...on, createUserMessage('next')], [exit as string])
		const [again] = ask([...off, createUserMessage('third')])
		expect(again).toContain('form="full"')
	})

	it('says it in full again after compaction dropped what was said', () => {
		expect(
			ask([createUserMessage('summary of earlier work'), createUserMessage('go')]),
		).toHaveLength(1)
	})

	it('points a run that cannot start a workflow at the Agent tool instead', () => {
		const [text] = ask([createUserMessage('go')], true, false)
		expect(text).toContain('not available in this run')
		expect(text).toContain('`Agent`')
		const history = withSaid([createUserMessage('go')], [text as string])
		const [sparse] = ask([...history, ...messagesAfter(HYPERMODE_REMINDER_EVERY)], true, false)
		expect(sparse).toContain('`Agent`')
	})
})

describe('the one-time workflow reminder after the first edit', () => {
	const call = (name: string) => [
		{ id: `c-${name}`, type: 'function' as const, function: { name, arguments: '{}' } },
	]
	const nudge = (
		messages: Message[],
		over: Partial<Parameters<typeof hypermodeWorkflowNudge>[0]> = {},
	) => hypermodeWorkflowNudge({ messages, on: true, toolListed: true, planMode: false, ...over })
	const edited = [
		createUserMessage('fix it'),
		createAssistantMessage(null, call('read')),
		createAssistantMessage(null, call('edit')),
	]

	it('fires once, after the first edit with no workflow in the turn', () => {
		expect(
			nudge([createUserMessage('fix it'), createAssistantMessage(null, call('read'))]),
		).toEqual([])
		const [text] = nudge(edited)
		expect(text).toContain('kind="hypermode-workflow"')
		expect(text).toContain('at least two agents')
		expect(nudge(withSaid(edited, [text as string]))).toEqual([])
	})

	it('does not count an edit that was refused or failed, since the reminder says it went through', () => {
		const refused = [
			createUserMessage('fix it'),
			createAssistantMessage(null, call('edit')),
			createToolMessage('Permission denied', 'c-edit', true),
		]
		expect(nudge(refused)).toEqual([])
		const succeeded = [
			createUserMessage('fix it'),
			createAssistantMessage(null, call('edit')),
			createToolMessage('ok', 'c-edit', false),
		]
		expect(nudge(succeeded)).toHaveLength(1)
	})

	it('speaks again in the next turn', () => {
		const said = withSaid(edited, nudge(edited))
		expect(
			nudge([
				...said,
				createUserMessage('and now this'),
				createAssistantMessage(null, call('write')),
			]),
		).toHaveLength(1)
	})

	it('is silent once a workflow was started in the turn', () => {
		expect(nudge([...edited, createAssistantMessage(null, call('workflow'))])).toEqual([])
		expect(
			nudge([
				createUserMessage('x'),
				createAssistantMessage(null, call('workflow')),
				createAssistantMessage(null, call('edit')),
			]),
		).toEqual([])
	})

	it('is silent with hypermode off, without the workflow tool, and in plan mode', () => {
		expect(nudge(edited, { on: false })).toEqual([])
		expect(nudge(edited, { toolListed: false })).toEqual([])
		expect(nudge(edited, { planMode: true })).toEqual([])
	})

	it('is not fed to a child agent: only the main turn builds the source with hypermode', async () => {
		const { createCliReminderSource } = await import('../index.js')
		const source = createCliReminderSource({ mode: () => 'auto' as never })
		expect(await source({ messages: edited, iteration: 2 } as never)).toEqual([])
		const main = createCliReminderSource({
			mode: () => 'auto' as never,
			hypermode: () => ({ on: true, toolListed: true }),
		})
		const out = await main({ messages: edited, iteration: 2 } as never)
		expect((out ?? []).some((t) => t.includes('kind="hypermode-workflow"'))).toBe(true)
	})
})
