import { expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from './projection.js'

const base = { sessionId: 'conversation', projectId: 'project' }
const update = (thread: ThreadState, update: Record<string, unknown>): ThreadState =>
	applyEvent(thread, { kind: 'update', ...base, update } as never)
const steer = (
	thread: ThreadState,
	status: string,
	inputId = 'in-1',
	prompt = 'Why not read it',
): ThreadState =>
	applyEvent(thread, {
		kind: 'live-input',
		sessionId: base.sessionId,
		inputId,
		prompt,
		status,
	} as never)
const order = (thread: ThreadState): string[] =>
	thread.timeline.flatMap((entry) => {
		if (entry.kind !== 'message') return [`[${entry.kind}]`]
		const message = thread.messages[entry.index]
		return [`${message?.role}:${message?.text}`]
	})
const start = (): ThreadState =>
	applyEvent(emptyThread(), { kind: 'prompt', sessionId: base.sessionId, prompt: 'Task' })

it('(a) steer sent during an end_turn answer: the reply that follows sits under the bubble', () => {
	let t = start()
	t = update(t, {
		kind: 'agent_message',
		messageId: 'm1',
		content: 'First answer',
		stopReason: 'end_turn',
	})
	t = steer(t, 'pending')
	// The reply arrives as a settled message (no chunks) before any receipt.
	t = update(t, {
		kind: 'agent_message',
		messageId: 'm2',
		content: 'Reply',
		stopReason: 'tool_use',
	})
	expect(order(t)).toEqual([
		'user:Task',
		'assistant:First answer',
		'user:Why not read it',
		'assistant:Reply',
	])
	// The late receipt changes nothing.
	t = steer(t, 'delivered')
	expect(order(t)).toEqual([
		'user:Task',
		'assistant:First answer',
		'user:Why not read it',
		'assistant:Reply',
	])
})

it('(b) steer delivered at a tool boundary, then text', () => {
	let t = start()
	t = update(t, {
		kind: 'agent_message',
		messageId: 'm1',
		content: 'Working',
		stopReason: 'tool_use',
	})
	t = steer(t, 'pending')
	t = steer(t, 'delivered')
	t = update(t, { kind: 'agent_message_chunk', messageId: 'm2', text: 'After' })
	expect(order(t)).toEqual([
		'user:Task',
		'assistant:Working',
		'user:Why not read it',
		'assistant:After',
	])
})

it('(c) first chunk without an id does not merge into the previous answer', () => {
	let t = start()
	t = update(t, { kind: 'agent_message', content: 'Done', stopReason: 'end_turn' })
	t = steer(t, 'pending')
	t = update(t, { kind: 'agent_message_chunk', text: 'Reply' })
	expect(order(t)).toEqual([
		'user:Task',
		'assistant:Done',
		'user:Why not read it',
		'assistant:Reply',
	])
	expect(t.liveInputs.every((item) => item.status === 'delivered')).toBe(true)
})

it('(d) two steers keep their send order above the reply', () => {
	let t = start()
	t = update(t, { kind: 'agent_message', messageId: 'm1', content: 'A', stopReason: 'end_turn' })
	t = steer(t, 'pending', 'in-1', 'one')
	t = steer(t, 'pending', 'in-2', 'two')
	t = update(t, { kind: 'agent_message', messageId: 'm2', content: 'B', stopReason: 'end_turn' })
	expect(order(t)).toEqual(['user:Task', 'assistant:A', 'user:one', 'user:two', 'assistant:B'])
	t = steer(t, 'delivered', 'in-1', 'one')
	t = steer(t, 'delivered', 'in-2', 'two')
	expect(order(t)).toEqual(['user:Task', 'assistant:A', 'user:one', 'user:two', 'assistant:B'])
})

it('a steer still pending stays out of the transcript while the same message keeps streaming', () => {
	let t = start()
	t = update(t, { kind: 'agent_message_chunk', messageId: 'm1', text: 'Part' })
	t = steer(t, 'pending')
	t = update(t, { kind: 'agent_message_chunk', messageId: 'm1', text: ' more' })
	expect(order(t)).toEqual(['user:Task', 'assistant:Part more'])
	expect(t.liveInputs[0]?.status).toBe('pending')
})

it('an unknown (possibly failed) steer is not placed by a later reply', () => {
	let t = start()
	t = update(t, { kind: 'agent_message', messageId: 'm1', content: 'A', stopReason: 'end_turn' })
	t = steer(t, 'unknown')
	t = update(t, { kind: 'agent_message', messageId: 'm2', content: 'B', stopReason: 'end_turn' })
	expect(order(t)).toEqual(['user:Task', 'assistant:A', 'assistant:B'])
	expect(t.liveInputs[0]?.status).toBe('unknown')
})
