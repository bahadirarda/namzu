import { describe, expect, it, vi } from 'vitest'

import { CardGate } from './card-gate.js'

/** A gate over a box the test fills and empties. */
function gate() {
	const box = { holds: false }
	const changed = vi.fn()
	return { box, changed, cards: new CardGate(() => box.holds, changed) }
}

describe('cards that arrive while the box holds something', () => {
	it('draws at once over an empty box, and holds over a full one', () => {
		const { box, cards } = gate()
		const first = vi.fn()
		cards.offer('a', first)
		expect(first).toHaveBeenCalledOnce()
		expect(cards.holding).toBe(false)

		box.holds = true
		const second = vi.fn()
		cards.offer('b', second)
		expect(second).not.toHaveBeenCalled()
		expect(cards.waits('b')).toBe(true)
		expect(cards.holding).toBe(true)
	})

	it('draws nothing while the box still holds, and each held card once, in arrival order', () => {
		const { box, cards } = gate()
		box.holds = true
		const order: string[] = []
		cards.offer('permission', () => order.push('permission'))
		cards.offer('question', () => order.push('question'))

		cards.release()
		expect(order).toEqual([])

		box.holds = false
		cards.release()
		cards.release()
		expect(order).toEqual(['permission', 'question'])
		expect(cards.holding).toBe(false)
	})

	it('never draws a card that closed while it waited', () => {
		const { box, cards, changed } = gate()
		box.holds = true
		const draw = vi.fn()
		cards.offer('a', draw)
		cards.withdraw('a')
		expect(cards.holding).toBe(false)
		box.holds = false
		cards.release()
		expect(draw).not.toHaveBeenCalled()
		expect(changed).toHaveBeenCalledTimes(2)
	})

	it('keeps only the newest drawing of a card offered again', () => {
		const { box, cards } = gate()
		box.holds = true
		const old = vi.fn()
		const next = vi.fn()
		cards.offer('permission', old)
		cards.offer('permission', next)
		box.holds = false
		cards.release()
		expect(old).not.toHaveBeenCalled()
		expect(next).toHaveBeenCalledOnce()
	})
})
