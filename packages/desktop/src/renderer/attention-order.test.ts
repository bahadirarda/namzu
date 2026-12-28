import { describe, expect, it } from 'vitest'
import { type Attention, nextNeedingAttention } from './attention-order.js'

const rows = [
	{ id: 'a', updatedAt: '2026-01-01T00:00:00Z' },
	{ id: 'b', updatedAt: '2026-01-03T00:00:00Z' },
	{ id: 'c', updatedAt: '2026-01-02T00:00:00Z' },
	{ id: 'd', updatedAt: '2026-01-04T00:00:00Z' },
]
const why = (reasons: Record<string, Attention>) => (id: string) => reasons[id]

describe('the next conversation that needs the person', () => {
	it('visits both of two waiting ones in two presses', () => {
		const waiting = why({ a: 'waiting', c: 'waiting' })
		const first = nextNeedingAttention(rows, waiting, 'b')
		expect(first).toBe('c')
		expect(nextNeedingAttention(rows, waiting, 'c')).toBe('a')
		expect(nextNeedingAttention(rows, waiting, 'a')).toBe('c')
	})

	it('takes those waiting for an answer before unread ones', () => {
		const mixed = why({ d: 'unread', a: 'waiting' })
		expect(nextNeedingAttention(rows, mixed, 'b')).toBe('a')
		expect(nextNeedingAttention(rows, mixed, 'a')).toBe('d')
	})

	it('does nothing when nothing asks, or only the one in front', () => {
		expect(nextNeedingAttention(rows, why({}), 'a')).toBeUndefined()
		expect(nextNeedingAttention(rows, why({ a: 'waiting' }), 'a')).toBeUndefined()
	})
})
