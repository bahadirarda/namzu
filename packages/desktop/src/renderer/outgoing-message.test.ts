import { describe, expect, it } from 'vitest'
import { emptyThread } from '../shared/projection.js'
import {
	type OutgoingMessage,
	leftBehind,
	rejoinsNewerWords,
	withOutgoing,
	withSent,
} from './outgoing-message.js'

const message = (overrides: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
	id: 'one',
	owner: 'project:p:workspace:w:g',
	text: 'a task',
	at: 0,
	attachments: [],
	state: 'sending',
	...overrides,
})

describe('a message sent from the start screen by a person who stays', () => {
	it('is not drawn there while it is on its way', () => {
		const sent = message({ away: true })
		expect(withSent(emptyThread(), [sent], sent.owner).messages).toEqual([])
		expect(
			withOutgoing({ rows: [] }, [sent], sent.owner, { ...emptyThread(), running: true }).rows,
		).toEqual([])
		// One that opens its conversation is drawn as before.
		expect(withSent(emptyThread(), [message()], sent.owner).messages).toHaveLength(1)
	})

	it('is drawn by its conversation, and where it stays unsent', () => {
		expect(leftBehind(message({ away: true, owner: 'conversation-1' }))).toBe(false)
		expect(leftBehind(message({ away: true, state: 'not-sent' }))).toBe(false)
	})
})

it('joins a failed worktree message to newer words only where its own conversation was in front', () => {
	expect(rejoinsNewerWords(message({ worktree: true }))).toBe(true)
	// The start screen's box holds the next task by then.
	expect(rejoinsNewerWords(message({ worktree: true, away: true }))).toBe(false)
	expect(rejoinsNewerWords(message())).toBe(false)
})
