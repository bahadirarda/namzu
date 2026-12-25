import { expect, it } from 'vitest'
import { PendingQueue, QUICK_ENTRY_MAX_LENGTH, VOICE_PRESS_KEPT_MS } from './pending-entries.js'

it('keeps lines in order, hands each out once, and ignores blank ones', () => {
	const queue = new PendingQueue()
	expect(queue.addLine('   ')).toBe(false)
	expect(queue.addLine(' first ')).toBe(true)
	expect(queue.addLine('second')).toBe(true)
	queue.addVoice()
	expect(queue.take()).toEqual({ quickEntries: ['first', 'second'], voice: true })
	expect(queue.take()).toEqual({ quickEntries: [], voice: false })
})

it('cuts a very long line', () => {
	const queue = new PendingQueue()
	queue.addLine('x'.repeat(QUICK_ENTRY_MAX_LENGTH + 50))
	expect(queue.take().quickEntries[0]).toHaveLength(QUICK_ENTRY_MAX_LENGTH)
})

it('does not let a press of the voice shortcut open a microphone later', () => {
	const queue = new PendingQueue()
	queue.addVoice(1_000)
	expect(queue.take(1_000 + VOICE_PRESS_KEPT_MS - 1).voice).toBe(true)
	queue.addVoice(1_000)
	expect(queue.take(1_000 + VOICE_PRESS_KEPT_MS).voice).toBe(false)
})

it('drops a press of the voice shortcut with the window it was meant for', () => {
	const queue = new PendingQueue()
	queue.addVoice(1_000)
	queue.aim('first')
	queue.release('first')
	expect(queue.take(1_001, 'second').voice).toBe(false)
})
