import { describe, expect, it } from 'vitest'
import { emptyThread } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { loadedParts, promptAfter, promptBefore, promptPosition } from './prompt-positions.js'

const you = (messageId: string): ChatMessage => ({ role: 'user', text: messageId, messageId })
const reply = (text: string): ChatMessage => ({ role: 'assistant', text })
const thread = (messages: ChatMessage[], historyStart: number) => ({
	...emptyThread(),
	messages,
	historyStart,
})

const oldest = thread([you('a'), reply('A'), you('b'), reply('B')], 0)
const older = thread([you('c'), reply('C1'), reply('C2')], 4)
const current = thread([reply('C3'), you('d'), reply('D')], 7)
const parts = loadedParts([oldest, older], current)

describe('where a loaded message stands', () => {
	it('says for an earlier page where that page ends', () => {
		expect(parts.map((part) => part.earlier)).toEqual([4, 7, undefined])
		expect(promptPosition(parts[0] as (typeof parts)[number], 'b', 1)).toEqual({
			userOrdinal: 1,
			messageId: 'b',
			earlier: 4,
		})
		expect(promptPosition(parts[2] as (typeof parts)[number], 'd', 0)).not.toHaveProperty('earlier')
	})

	it('finds the message a branch from a reply ends before, on a later page too', () => {
		expect(promptAfter(parts, oldest.messages[1] as ChatMessage)).toMatchObject({
			message: { messageId: 'b' },
			userOrdinal: 1,
			part: { earlier: 4 },
		})
		expect(promptAfter(parts, oldest.messages[3] as ChatMessage)).toMatchObject({
			message: { messageId: 'c' },
			userOrdinal: 0,
			part: { earlier: 7 },
		})
		// The reply runs on into the conversation as it was opened.
		expect(promptAfter(parts, older.messages[1] as ChatMessage)).toMatchObject({
			message: { messageId: 'd' },
			userOrdinal: 0,
			part: { thread: current },
		})
	})

	it('says when nothing follows, and when the reply is not loaded', () => {
		expect(promptAfter(parts, current.messages[2] as ChatMessage)).toBe('end')
		expect(promptAfter(parts, reply('elsewhere'))).toBeUndefined()
	})

	it('finds the message a reply answers', () => {
		expect(promptBefore(parts, oldest.messages[3] as ChatMessage)?.messageId).toBe('b')
		expect(promptBefore(parts, older.messages[2] as ChatMessage)?.messageId).toBe('c')
		expect(promptBefore(parts, reply('elsewhere'))).toBeUndefined()
	})
})
