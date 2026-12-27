import { expect, it } from 'vitest'
import { applyEvent, emptyThread, queueParked } from './projection.js'

it('places a delayed delivered input before the following assistant reply without duplicating it', () => {
	let thread = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 'conversation',
		prompt: 'Original request',
	})
	thread = applyEvent(thread, {
		kind: 'live-input',
		sessionId: 'conversation',
		inputId: 'input-1',
		prompt: 'New direction',
		status: 'unknown',
	})
	thread = applyEvent(thread, {
		kind: 'update',
		projectId: 'project',
		sessionId: 'conversation',
		update: { kind: 'agent_message_chunk', text: 'Following answer' },
	})
	thread = applyEvent(thread, {
		kind: 'live-input',
		sessionId: 'conversation',
		inputId: 'input-1',
		prompt: 'New direction',
		status: 'pending',
	})
	thread = applyEvent(thread, {
		kind: 'live-input',
		sessionId: 'conversation',
		inputId: 'input-1',
		prompt: 'New direction',
		status: 'delivered',
	})
	thread = applyEvent(thread, {
		kind: 'live-input',
		sessionId: 'conversation',
		inputId: 'input-1',
		prompt: 'New direction',
		status: 'delivered',
	})
	expect(
		thread.timeline.flatMap((entry) =>
			entry.kind === 'message' ? [thread.messages[entry.index]?.text] : [],
		),
	).toEqual(['Original request', 'New direction', 'Following answer'])
	expect(thread.messages.filter((message) => message.role === 'user')).toHaveLength(2)
})

it('drops delivered receipts when the turn settles but keeps unconfirmed ones', () => {
	let thread = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 'conversation',
		prompt: 'Original request',
	})
	for (const [inputId, status] of [
		['done', 'pending'],
		['done', 'delivered'],
		['lost', 'unknown'],
	] as const)
		thread = applyEvent(thread, {
			kind: 'live-input',
			sessionId: 'conversation',
			inputId,
			prompt: inputId,
			status,
		})
	const state = (running: boolean) =>
		applyEvent(thread, {
			kind: 'state',
			sessionId: 'conversation',
			running,
			queued: [],
		} as never)
	expect(state(true).liveInputs.map((item) => item.id)).toEqual(['done', 'lost'])
	expect(state(false).liveInputs.map((item) => [item.id, item.status])).toEqual([
		['lost', 'unknown'],
	])
})

it('parks queued messages after a stop but not after a clean end', () => {
	const queuedItems = [{ id: 'q', prompt: 'Later' }] as never
	const base = { running: false, queuedItems }
	expect(queueParked({ ...base, stopReason: 'cancelled' })).toBe(true)
	expect(queueParked({ ...base, stopReason: 'end_turn' })).toBe(false)
	expect(queueParked({ ...base, running: true, stopReason: undefined })).toBe(false)
	expect(queueParked({ running: false, queuedItems: [], stopReason: 'cancelled' })).toBe(false)
})

it('puts a message the model was just asked with after everything shown until then', () => {
	let thread = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 'conversation',
		prompt: 'Original request',
	})
	const input = { sessionId: 'conversation', inputId: 'input-1', prompt: 'New direction' }
	thread = applyEvent(thread, { kind: 'live-input', ...input, status: 'pending' })
	// What the reply did between the send and the model's next request came before the message.
	thread = applyEvent(thread, {
		kind: 'update',
		projectId: 'project',
		sessionId: 'conversation',
		update: {
			kind: 'tool_call',
			toolCallId: 'read-1',
			title: 'read',
			status: 'pending',
			view: { kind: 'generic', label: 'read' },
		},
	})
	thread = applyEvent(thread, { kind: 'live-input', ...input, status: 'delivered', atEnd: true })
	expect(
		thread.timeline.map((entry) =>
			entry.kind === 'message' ? thread.messages[entry.index]?.text : entry.kind,
		),
	).toEqual(['Original request', 'tool', 'New direction'])
})

/** A message sent into a running reply whose receipt is still out when a later reply starts. */
const placedByTheReply = () => {
	let thread = applyEvent(emptyThread(), {
		kind: 'prompt',
		sessionId: 'conversation',
		prompt: 'Original request',
	})
	thread = applyEvent(thread, {
		kind: 'live-input',
		sessionId: 'conversation',
		inputId: 'input-1',
		prompt: 'New direction',
		status: 'pending',
	})
	return applyEvent(thread, {
		kind: 'update',
		projectId: 'project',
		sessionId: 'conversation',
		update: { kind: 'agent_message_chunk', text: 'Following answer' },
	})
}
const receipt = (status: 'delivered' | 'queued', withdrawn?: true) =>
	({
		kind: 'live-input',
		sessionId: 'conversation',
		inputId: 'input-1',
		prompt: 'New direction',
		status,
		...(withdrawn ? { withdrawn } : {}),
	}) as const
const said = (thread: ReturnType<typeof placedByTheReply>) =>
	thread.timeline.flatMap((entry) =>
		entry.kind === 'message' ? [thread.messages[entry.index]?.text] : [],
	)

it('keeps a message placed only by a later reply askable until the engine says it was read', () => {
	const placed = placedByTheReply()
	expect(said(placed)).toEqual(['Original request', 'New direction', 'Following answer'])
	expect(placed.liveInputs).toMatchObject([{ status: 'delivered', assumed: true }])
	// The settled reply does not drop it: the engine has not confirmed it.
	const settled = applyEvent(placed, {
		kind: 'state',
		projectId: 'project',
		sessionId: 'conversation',
		running: false,
		queued: 0,
		queuedItems: [],
	} as never)
	expect(settled.liveInputs).toHaveLength(1)
	const read = applyEvent(placed, receipt('delivered'))
	expect(read.liveInputs[0]?.assumed).toBeUndefined()
	expect(said(read)).toEqual(said(placed))
})

it('takes the bubble away with a message that was not read after all, so it is not shown twice', () => {
	for (const event of [receipt('queued'), receipt('queued', true)]) {
		const after = applyEvent(placedByTheReply(), event)
		expect(after.liveInputs).toEqual([])
		expect(said(after)).toEqual(['Original request', 'Following answer'])
		expect(after.messages.map((message) => message.text)).not.toContain('New direction')
	}
})
