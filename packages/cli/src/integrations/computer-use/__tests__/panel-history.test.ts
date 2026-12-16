import {
	type Message,
	createAssistantMessage,
	createToolMessage,
	createUserMessage,
	generateMessageId,
} from '@namzu/sdk'
import { expect, it } from 'vitest'
import { PanelHistory } from '../panel-history.js'

it('accepts only the new request from a host and the settled answer from this panel', () => {
	const history = new PanelHistory()
	const begin = (input: readonly Message[]) => history.begin(input, 'panel')
	const stale = [
		createUserMessage('Open Notes'),
		createAssistantMessage('Working'),
		createToolMessage('Private window', 'old'),
	]
	const latest = createUserMessage('What is two plus two?')
	const first = begin([...stale, latest])
	expect(first.messages).toEqual([latest])
	first.complete('Four.')
	begin([createUserMessage('interrupted')])
	const next = createUserMessage('And one more?')
	expect(begin([...stale, next]).messages).toEqual([
		{ role: 'user', content: latest.content },
		{ role: 'assistant', content: 'Four.' },
		next,
	])
	const pending = begin([next])
	expect(history.begin([next], 'other').messages).toEqual([next])
	pending.complete('Late result')
	expect(history.begin([next], 'other').messages).toEqual([next])
	history.clear()
	expect(begin([next]).messages).toEqual([next])
	expect(() => begin(stale)).toThrow(/new user request/)
	expect(() => begin([{ ...latest, id: generateMessageId() }])).toThrow(/new user request/)
	expect(() =>
		begin([
			createUserMessage('runtime', undefined, { type: 'runtime-context', kind: 'turn-context' }),
		]),
	).toThrow(/new user request/)
})

it('keeps pasted data and attachments in their original turn without replaying them as instructions', () => {
	const history = new PanelHistory()
	const begin = (input: readonly Message[]) => history.begin(input, 'panel')
	for (const request of [
		{ ...createUserMessage('paste'), pasted: [{ start: 0, end: 5, nonce: 'abcd' }] },
		createUserMessage('attachment', [{ mediaType: 'image/png', data: 'AAAA' }]),
		createUserMessage('a'.repeat(1001)),
	]) {
		begin([createUserMessage('First')]).complete('First answer')
		const current = begin([request])
		expect(current.messages.at(-1)).toEqual(request)
		current.complete('Reply')
		const next = createUserMessage('Next')
		expect(begin([next]).messages).toEqual([next])
	}
	begin([createUserMessage('Question')]).complete('b'.repeat(1001))
	const last = createUserMessage('New task')
	expect(begin([last]).messages).toEqual([last])
})
