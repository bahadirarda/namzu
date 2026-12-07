import { expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from './projection.js'

const base = { sessionId: 'conversation', projectId: 'project' }
const update = (thread: ThreadState, update: Record<string, unknown>): ThreadState =>
	applyEvent(thread, { kind: 'update', ...base, update } as never)
const start = (): ThreadState =>
	applyEvent(emptyThread(), { kind: 'prompt', sessionId: base.sessionId, prompt: 'Task' })

const web = {
	citedText: 'Opens at nine.',
	documentIndex: 0,
	sourceKind: 'web',
	url: 'https://example.org/park',
	title: 'Park hours',
	location: { kind: 'web' },
}

it('a settled reply keeps the sources the model reported, beside its text', () => {
	let t = start()
	t = update(t, { kind: 'agent_message_chunk', messageId: 'm1', text: 'It opens at nine.' })
	t = update(t, {
		kind: 'agent_message',
		messageId: 'm1',
		content: 'It opens at nine.',
		citations: [web],
		stopReason: 'end_turn',
	})
	const reply = t.messages.find((message) => message.role === 'assistant')
	expect(reply?.text).toBe('It opens at nine.')
	expect(reply?.citations).toEqual([web])
})

it('a reply that cited nothing carries no sources field', () => {
	let t = start()
	t = update(t, {
		kind: 'agent_message',
		messageId: 'm1',
		content: 'Hello',
		stopReason: 'end_turn',
	})
	expect(t.messages.at(-1)).not.toHaveProperty('citations')
})

it('with explicit text parts the sources go to the last part only', () => {
	let t = start()
	t = update(t, {
		kind: 'agent_message',
		messageId: 'm1',
		textParts: [
			{ id: 'a', text: 'Checking.', phase: 'commentary' },
			{ id: 'b', text: 'It opens at nine.', phase: 'final_answer' },
		],
		citations: [web],
		stopReason: 'end_turn',
	})
	const replies = t.messages.filter((message) => message.role === 'assistant')
	expect(replies.map((message) => message.citations?.length ?? 0)).toEqual([0, 1])
})
