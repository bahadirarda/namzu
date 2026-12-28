import type { AcpTask } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { type HistoryWorkSnapshot, restoreHistoryWork } from '../shared/history-work.js'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { PlanRow, PlanTouched } from './plan-row-view.js'
import { isTaskEntry, planChanges } from './plan-row.js'
import { Transcript } from './transcript.js'
import { workDisclosureKey } from './workspace-presentation.js'

function thread(
	calls: { title: string; status?: string; facts?: unknown }[],
): Parameters<typeof planChanges>[0] {
	return {
		timeline: calls.map((_, index) => ({
			kind: 'tool',
			id: `call-${index}`,
			turn: 1,
		})),
		tools: Object.fromEntries(
			calls.map((call, index) => [
				`call-${index}`,
				{ toolCallId: `call-${index}`, status: 'completed', ...call },
			]),
		),
	} as unknown as Parameters<typeof planChanges>[0]
}
const change = (name: string, subject?: string) => ({
	kind: 'task_change',
	change: name,
	subject,
})
const drawn = (changes: ReturnType<typeof planChanges>) =>
	renderToStaticMarkup(createElement(PlanTouched, { changes, open: true }))

it('names what one call changed on the line itself', () => {
	const one = planChanges(
		thread([{ title: 'task_update', facts: change('completed', 'Write the parser') }]),
		1,
	)
	expect(one.map((entry) => entry.text)).toEqual(['Completed task · Write the parser'])
	expect(drawn(one)).toContain('Completed task · Write the parser')
	expect(drawn(one)).not.toContain('Updated tasks')
})

it('opens several changes from one line, one row for each call that has settled', () => {
	const changes = planChanges(
		thread([
			{ title: 'task_create', facts: change('added', 'Draft') },
			{ title: 'task_list' },
			{
				title: 'task_update',
				status: 'failed',
				facts: change('updated', 'Ship'),
			},
			{
				title: 'task_update',
				status: 'pending',
				facts: change('started', 'Later'),
			},
		]),
		1,
	)
	expect(changes.map((entry) => entry.text)).toEqual([
		'Added task · Draft',
		'Couldn’t update task · Ship',
	])
	const html = drawn(changes)
	expect(html).toContain('Updated tasks')
	expect(html).toContain('Added task · Draft')
	expect(html).toContain('data-status="failed"')
})

it('computes no difference for a list written whole, and says an emptied one', () => {
	const written = planChanges(thread([{ title: 'todo_write' }]), 1)
	expect(written).toEqual([])
	expect(drawn(written)).toContain('Updated tasks')
	const cleared = { title: 'todo_write', facts: change('cleared') }
	expect(planChanges(thread([cleared]), 1).map((entry) => entry.text)).toEqual(['Cleared tasks'])
	expect(planChanges(thread([cleared, { title: 'todo_write' }]), 1)).toEqual([])
	// The row left with no list says the same.
	const tasks: AcpTask[] = []
	expect(
		renderToStaticMarkup(
			createElement(PlanRow, {
				tasks,
				turnLive: false,
				changes: planChanges(thread([cleared]), 1),
			}),
		),
	).toContain('Cleared tasks')
})

it('keeps another turn’s calls off the line', () => {
	expect(
		planChanges(thread([{ title: 'task_create', facts: change('added', 'Draft') }]), 2),
	).toEqual([])
})

type SavedFacts = HistoryWorkSnapshot['tools'][number]['facts']

function reopened(name: string, facts?: SavedFacts) {
	const snapshot: HistoryWorkSnapshot = {
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'u1', turnId: 't1', order: 1 },
			{ index: 1, messageId: 'a1', turnId: 't1', order: 4 },
		],
		turns: [{ turnId: 't1', userMessageId: 'u1', order: 0, status: 'completed' }],
		tools: [
			{
				turnId: 't1',
				toolUseId: 'c1',
				name,
				order: 2,
				status: 'completed',
				presentation: { kind: 'generic', label: '', visibility: 'hidden' },
				...(facts ? { facts } : {}),
			},
		],
	}
	const thread = restoreHistoryWork(
		emptyThread(),
		[
			{ role: 'user', text: 'Go' },
			{ role: 'assistant', text: 'Done.' },
		],
		snapshot,
	)
	const entry = thread.timeline.find((item) => item.kind === 'tool')
	if (!entry || entry.kind !== 'tool') throw new Error('the call was not restored')
	return { thread, entry }
}

it('names the change after reopening, though the call’s receipt is empty', () => {
	const { thread: restored, entry } = reopened('task_update', {
		kind: 'task_change',
		change: 'started',
		subject: 'Draft',
	})
	expect(isTaskEntry(restored, entry)).toBe(true)
	expect(planChanges(restored, entry.turn ?? -1).map((item) => item.text)).toEqual([
		'Started task · Draft',
	])
})

it('folds a reopened write that names no change into the task line', () => {
	const { thread: restored, entry } = reopened('todo_write')
	expect(isTaskEntry(restored, entry)).toBe(true)
	expect(planChanges(restored, entry.turn ?? -1)).toEqual([])
})

/** A reply that changed the plan, then a later one: the first says what its calls did. */
function twoPlanReplies(): ThreadState {
	let thread = emptyThread()
	for (const [turn, subject] of ['Write the parser', 'Ship it'].entries()) {
		thread = applyEvent(thread, { kind: 'prompt', sessionId: 's', prompt: 'Go', at: turn })
		thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: true, queued: [] })
		for (const status of ['pending', 'completed'] as const)
			thread = applyEvent(thread, {
				kind: 'update',
				sessionId: 's',
				projectId: 'p',
				update: {
					kind: 'tool_call',
					toolCallId: `call-${turn}`,
					title: 'task_update',
					status,
					view: { kind: 'generic', label: '' },
					...(status === 'completed'
						? { facts: { kind: 'task_change', change: 'completed', subject } }
						: {}),
				},
			})
		thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: false, queued: [] })
	}
	return {
		...thread,
		tasks: [{ taskId: 't1', subject: 'Ship it', status: 'completed', blockedBy: [] }],
	}
}

it('says in the conversation what an earlier reply changed', () => {
	const html = renderToStaticMarkup(createElement(Transcript, { thread: twoPlanReplies() }))
	expect(html).toContain('Completed task · Write the parser')
	expect(html).not.toContain('Updated tasks')
})

it('keeps the line of several changes as the person left it', () => {
	const thread = twoPlanReplies()
	const first = thread.timeline.find((entry) => entry.kind === 'tool')
	if (first?.kind !== 'tool') throw new Error('no call was drawn')
	// A second change in the same reply, so the line has something to open.
	const several: ThreadState = {
		...thread,
		timeline: thread.timeline.flatMap((entry) =>
			entry === first ? [entry, { ...first, id: 'again' }] : [entry],
		),
		tools: {
			...thread.tools,
			again: { ...thread.tools[first.id]!, toolCallId: 'again' },
		},
	}
	const line = (open: boolean) => {
		const key = workDisclosureKey(first.turn ?? -1, 'plan') ?? ''
		const html = renderToStaticMarkup(
			createElement(Transcript, {
				thread: several,
				workDisclosures: { [key]: open },
				onWorkDisclosureChange: () => {},
			}),
		)
		return /<button\b[^>]*plan-trigger[^>]*>/.exec(html)?.[0]
	}
	expect(line(true)).toContain('aria-expanded="true"')
	expect(line(false)).toContain('aria-expanded="false"')
})
