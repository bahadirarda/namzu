import { describe, expect, it } from 'vitest'
import { LiveRecap } from './live-recap.js'

function recap() {
	let now = 0
	const made = new LiveRecap(() => now)
	const wait = (ms: number) => {
		now += ms
	}
	return { recap: made, wait }
}
const click = { kind: 'click', x: 1, y: 2, modifiers: [] } as never

describe('what a session that takes over is told', () => {
	it('goes by the tasks the service holds, however long the silence before the loss', () => {
		const { recap: record, wait } = recap()
		record.sending(click)('sent')
		wait(60_000)
		record.lose(1)
		expect(record.brief().unfinished).toBe(true)
	})

	it('finds nothing unfinished where the service holds no task under way, just after a command', () => {
		const { recap: record } = recap()
		record.sending(click)('sent')
		record.recorded()
		record.lose(0)
		expect(record.brief().unfinished).toBe(false)
	})

	it('goes by the last command where the service has recorded no task since it', () => {
		const { recap: record, wait } = recap()
		record.recorded()
		record.sending(click)('sent')
		wait(1000)
		record.lose(0)
		expect(record.brief().unfinished).toBe(true)
		const typed = recap()
		typed.recap.recorded()
		typed.recap.requested('Rename the files.')
		typed.recap.lose(0)
		expect(typed.recap.brief().unfinished).toBe(true)
	})

	it('keeps what was typed before a remark, oldest first', () => {
		const { recap: record } = recap()
		record.requested('Rename the files but not the budget.')
		record.requested('nice, you are fast')
		expect(record.brief()).toMatchObject({
			request: 'nice, you are fast',
			before: ['Rename the files but not the budget.'],
		})
		for (let n = 0; n < 5; n++) record.requested(`message ${n}`)
		expect(record.brief().before).toEqual(['message 1', 'message 2', 'message 3'])
		record.requested('a'.repeat(4000))
		record.requested('b'.repeat(4000))
		record.requested('go')
		expect(record.brief().before).toEqual(['b'.repeat(4000)])
	})

	it('drops the typed words of work the service has since marked done', () => {
		let newest = 0
		const record = new LiveRecap(
			() => 0,
			undefined,
			undefined,
			() => newest,
		)
		record.requested('Send the invoice.')
		newest = 1
		record.requested('nice, you are fast')
		record.finished()
		expect(record.brief().request).toBe('nice, you are fast')
		expect(record.brief().before).toBeUndefined()
	})

	it('tells a successor nothing from before the person cleared the record', () => {
		let cleared = 0
		const record = new LiveRecap(
			() => 0,
			undefined,
			() => cleared,
		)
		record.titled('Private work')
		record.requested('Send the private note.')
		record.sending(click)('sent')
		cleared++
		record.lose()
		expect(record.brief()).toEqual({ done: [], unsure: [], unfinished: false })
	})

	it('goes by how recent the last command was where the service keeps no tasks here', () => {
		const { recap: record, wait } = recap()
		record.sending(click)('sent')
		wait(14_000)
		record.lose()
		expect(record.brief().unfinished).toBe(true)
		const later = recap()
		later.recap.sending(click)('sent')
		later.wait(16_000)
		later.recap.lose()
		expect(later.recap.brief().unfinished).toBe(false)
	})

	it('does not count a typed question alone as unfinished work', () => {
		const { recap: record, wait } = recap()
		record.asked('What is this?')
		wait(60_000)
		record.lose()
		expect(record.brief()).toMatchObject({
			typed: 'What is this?',
			unfinished: false,
		})
	})

	it('keeps work unfinished over two losses in a row', () => {
		const { recap: record, wait } = recap()
		record.taskStarted('Open Notes.')
		record.lose()
		wait(30_000)
		record.lose()
		expect(record.brief().unfinished).toBe(true)
	})

	it.each(['activated', 'delivered'] as const)('lists a task that was %s as unsure', (outcome) => {
		const { recap: record } = recap()
		record.taskStarted('Open Notes.')
		record.taskEnded(outcome)
		expect(record.brief()).toMatchObject({
			done: [],
			unsure: ['task: Open Notes.'],
		})
	})

	it('lists a reported task as done', () => {
		const { recap: record } = recap()
		record.taskStarted('Open Notes.')
		record.taskEnded('reported')
		expect(record.brief()).toMatchObject({
			done: ['task: Open Notes.'],
			unsure: [],
		})
	})

	it('keeps the newer typed request when an older receipt comes late', () => {
		const { recap: record } = recap()
		record.typing('a', 'first')
		record.typing('b', 'second')
		record.taken('b')
		record.taken('a')
		expect(record.brief().request).toBe('second')
	})

	it('says the person stopped the work, until they ask for something', () => {
		const { recap: record } = recap()
		record.taskStarted('Open Notes.')
		record.stopped()
		record.lose(0)
		expect(record.brief()).toMatchObject({ stopped: true, unfinished: false })
		record.requested('Open Mail.')
		expect(record.brief()).not.toHaveProperty('stopped')
	})
})
