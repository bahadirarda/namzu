import {
	type Message,
	createAssistantMessage,
	createToolMessage,
	createUserMessage,
	generateMessageId,
	lastPromptText,
	turnContextEntries,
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
	const followUp = begin([...stale, next]).messages
	expect(followUp).toHaveLength(2)
	expect(followUp.at(-1)).toBe(next)
	expect(lastPromptText(followUp)).toBe(next.content)
	expect(turnContextEntries(followUp, 'panel-history')).toEqual([
		expect.stringContaining(JSON.stringify([{ question: latest.content, answer: 'Four.' }])),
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

it('accepts one completion only for the current request, even after returning to a previous scope', () => {
	const history = new PanelHistory()
	const begin = (text: string, scope = 'panel') => history.begin([createUserMessage(text)], scope)
	const old = begin('Old request')
	begin('Other session', 'other')
	const superseded = begin('Superseded same-scope request')
	const current = begin('Current request')
	old.complete('Old scope result')
	superseded.complete('Superseded result')
	current.complete('Current result')
	current.complete('Duplicate result')
	const followUp = begin('Follow-up').messages
	expect(JSON.stringify(followUp)).not.toMatch(
		/Old scope result|Superseded result|Duplicate result/,
	)
	const [context] = turnContextEntries(followUp, 'panel-history')
	expect(context).toContain('Current result')
	const late = begin('Late request')
	history.clear()
	const fresh = begin('Fresh request')
	late.complete('Cleared result')
	fresh.complete('Fresh result')
	const [newContext] = turnContextEntries(begin('Next').messages, 'panel-history')
	expect(newContext).toContain('Fresh result')
	expect(newContext).not.toMatch(/Cleared result|Current result/)
})

it.each([
	['Set password=only-for-this-request', 'Done'],
	['Read the screen', '{"password":"only-for-this-request"}'],
	['Read the screen', 'data:image/png;base64,AAAA'],
])('omits sensitive text and embedded image data from follow-up context', (question, answer) => {
	const history = new PanelHistory()
	const request = createUserMessage(question)
	const turn = history.begin([request], 'panel')
	expect(turn.messages).toEqual([request])
	turn.complete(answer)
	const followUp = createUserMessage('New request')
	expect(history.begin([followUp], 'panel').messages).toEqual([followUp])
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
