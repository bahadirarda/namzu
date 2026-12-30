import { expect, it } from 'vitest'
import {
	MENU_COMMAND_KEPT_MS,
	PendingQueue,
	QUICK_ENTRY_MAX_LENGTH,
	VOICE_PRESS_KEPT_MS,
} from './pending-entries.js'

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

it('hands a conversation chosen in a menu to the window meant for it, once, the later choice', () => {
	const queue = new PendingQueue()
	queue.addConversation('first', 1_000)
	queue.addConversation('second', 1_001)
	queue.aim('opened')
	expect(queue.take(1_002, 'another').conversation).toBeUndefined()
	expect(queue.choiceWaits(1_002)).toBe(true)
	expect(queue.take(1_002, 'opened').conversation).toBe('second')
	expect(queue.choiceWaits(1_002)).toBe(false)
	expect(queue.take(1_003, 'opened').conversation).toBeUndefined()
})

it('keeps a conversation for the window brought forward while its page is still loading', () => {
	const queue = new PendingQueue()
	queue.take(1_000, 'up')
	expect(queue.keepChoiceFor('up', 'chosen', 1_000)).toBe(false)
	expect(queue.choiceWaits(1_000)).toBe(false)
	expect(queue.keepChoiceFor('loading', 'chosen', 1_000, 'report', '/project')).toBe(true)
	expect(queue.take(1_001, 'up').conversation).toBeUndefined()
	expect(queue.take(1_002, 'loading')).toMatchObject({
		conversation: 'chosen',
		task: 'report',
		folder: '/project',
	})
})

it('knows which window hears what it is told: one whose page has asked, until that page is gone', () => {
	const queue = new PendingQueue()
	expect(queue.hears('opening')).toBe(false)
	queue.take(1_000, 'opening', true)
	expect(queue.hears('opening')).toBe(false)
	queue.take(1_000, 'opening')
	expect(queue.hears('opening')).toBe(true)
	queue.leave('opening')
	expect(queue.hears('opening')).toBe(false)
	queue.take(1_001, 'opening')
	queue.release('opening')
	expect(queue.hears('opening')).toBe(false)
})

it('does not open a chosen conversation by itself much later', () => {
	const queue = new PendingQueue()
	queue.addConversation('chosen', 1_000)
	expect(queue.choiceWaits(1_000 + MENU_COMMAND_KEPT_MS)).toBe(false)
	expect(queue.take(1_000 + MENU_COMMAND_KEPT_MS).conversation).toBeUndefined()
})

it('hands a scheduled run chosen with no window up together with its task, or the task alone', () => {
	const queue = new PendingQueue()
	queue.addConversation('run', 1_000, 'digest', '/a/folder')
	expect(queue.take(1_001)).toMatchObject({
		conversation: 'run',
		task: 'digest',
		folder: '/a/folder',
	})
	queue.addConversation('', 1_000, 'digest')
	expect(queue.choiceWaits(1_001)).toBe(true)
	const alone = queue.take(1_001)
	expect(alone.task).toBe('digest')
	expect(alone.conversation).toBeUndefined()
	queue.addConversation('run', 1_000, 'digest')
	queue.addConversation('chosen', 1_001)
	expect(queue.take(1_002).task).toBeUndefined()
})
