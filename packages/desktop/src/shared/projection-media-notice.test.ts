import { expect, it } from 'vitest'
import { applyEvent, emptyThread } from './projection.js'

const notice = {
	kind: 'update',
	projectId: 'p',
	sessionId: 's',
	at: 5,
	update: { kind: 'media_omitted', text: '2 pictures were left out of this request.' },
} as const

it('keeps what was left out of a request until the next message is sent', () => {
	const sent = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Hi', at: 1 })
	const told = applyEvent(sent, notice)
	expect(told.mediaNotice).toBe('2 pictures were left out of this request.')
	expect(told.messages).toBe(sent.messages)
	expect(
		applyEvent(told, { kind: 'prompt', sessionId: 's', prompt: 'Again', at: 9 }).mediaNotice,
	).toBeUndefined()
})
