import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ControlTaskQueue, REQUEST_LIMIT, changeQueue, emptyQueue } from './control-task-queue.js'

const add = (queue: typeof emptyQueue, text: string) =>
	changeQueue(changeQueue(queue, { type: 'draft', text }), { type: 'save' })

it('keeps separate IDs even for identical tasks and never reuses a removed ID', () => {
	let queue = add(add(emptyQueue, ' Check the window  '), 'Check the window')
	expect(queue.tasks).toEqual([
		{ id: 1, text: 'Check the window' },
		{ id: 2, text: 'Check the window' },
	])
	queue = changeQueue(queue, { type: 'remove', id: 1 })
	queue = add(queue, 'Check the window')
	expect(queue.tasks.map((task) => task.id)).toEqual([2, 3])
	expect(emptyQueue.tasks).toHaveLength(0)
})

it('keeps an edit attached to its task across reordering and ignores stale acknowledgements', () => {
	let queue = add(add(emptyQueue, 'one'), 'two')
	const previous = queue.tasks[1]
	if (!previous) throw new Error('missing task')
	queue = changeQueue(queue, { type: 'edit', id: previous.id })
	queue = changeQueue(queue, { type: 'first', id: previous.id })
	queue = add(queue, 'corrected two')
	expect(queue.tasks).toEqual([
		{ id: 2, text: 'corrected two' },
		{ id: 1, text: 'one' },
	])
	expect(changeQueue(queue, { type: 'sent', task: previous })).toBe(queue)
	const latest = queue.tasks[0]
	if (!latest) throw new Error('missing task')
	queue = changeQueue(queue, { type: 'sent', task: latest })
	expect(queue.tasks).toEqual([{ id: 1, text: 'one' }])
	expect(changeQueue(queue, { type: 'sent', task: latest })).toBe(queue)
})

it('preserves unsaved drafts on collapse, never replaces one when picking another task', () => {
	let queue = changeQueue(add(emptyQueue, 'one'), { type: 'toggle' })
	queue = changeQueue(queue, { type: 'draft', text: 'two' })
	expect(changeQueue(queue, { type: 'edit', id: 1 })).toBe(queue)
	expect(changeQueue(queue, { type: 'toggle' }).draft).toBe('two')
	queue = changeQueue(queue, { type: 'cancel' })
	expect(queue.draft).toBe('')
	queue = changeQueue(queue, { type: 'edit', id: 1 })
	queue = changeQueue(queue, { type: 'remove', id: 1 })
	expect(queue.editing).toBeUndefined()
	expect(queue.draft).toBe('')
	expect(add(queue, ' ').tasks).toHaveLength(0)
	expect(add(queue, 'a'.repeat(REQUEST_LIMIT + 2)).tasks[0]?.text).toHaveLength(REQUEST_LIMIT)
})

it('holds literal commands and shows start only when ready, never on render', () => {
	const queue = add(add(emptyQueue, 'move626,130\nclick\ntext Selam'), '<a href="evil">Stop</a>')
	const start = vi.fn()
	for (const ready of [false, true]) {
		const markup = renderToStaticMarkup(
			createElement(ControlTaskQueue, { queue, dispatch: vi.fn(), sending: false, ready, start }),
		)
		expect(markup.includes('Start task 1')).toBe(ready)
		expect(markup).toContain('Move task 2 to top')
		expect(markup).toContain('Remove task 2')
		expect(markup).not.toContain('<a href')
		expect(markup).toContain('text Selam')
		expect(start).not.toHaveBeenCalled()
	}
})
