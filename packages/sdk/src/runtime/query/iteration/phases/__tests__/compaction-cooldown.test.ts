import { describe, expect, it } from 'vitest'

import type { Message } from '../../../../../types/message/index.js'
import {
	COMPACTION_COOLDOWN_WINDOW_FRACTION,
	compactionCoolingDown,
	noteCompactionDone,
} from '../compaction-breaker.js'
import type { IterationContext } from '../context.js'

const user = (chars: number): Message => ({
	role: 'user',
	content: 'x'.repeat(chars),
	timestamp: 1,
})

function context(messages: Message[]) {
	return { recorder: { messages } } as unknown as IterationContext
}

describe('no second pass until the conversation has grown', () => {
	it('does not hold back the first pass of a turn', () => {
		expect(compactionCoolingDown(context([user(40_000)]), 60_000)).toBe(false)
	})

	it('holds back a pass while the growth is under a twentieth of the window', () => {
		const messages = [user(40_000)]
		const ctx = context(messages)
		noteCompactionDone(ctx, messages)
		expect(COMPACTION_COOLDOWN_WINDOW_FRACTION).toBe(0.05)
		messages.push(user(4_000)) // about 1k tokens, 60k window: 3k needed
		expect(compactionCoolingDown(ctx, 60_000)).toBe(true)
	})

	it('lets the next pass run once the conversation has grown enough', () => {
		const messages = [user(40_000)]
		const ctx = context(messages)
		noteCompactionDone(ctx, messages)
		messages.push(user(14_000)) // about 3.5k tokens
		expect(compactionCoolingDown(ctx, 60_000)).toBe(false)
	})

	it('counts a smaller conversation after a pass as still cooling', () => {
		const messages = [user(40_000)]
		const ctx = context(messages)
		noteCompactionDone(ctx, messages)
		messages.length = 0
		messages.push(user(1_000))
		expect(compactionCoolingDown(ctx, 60_000)).toBe(true)
	})
})
