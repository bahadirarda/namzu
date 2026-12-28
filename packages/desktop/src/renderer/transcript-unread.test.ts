import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { emptyThread, restoreMessages } from '../shared/projection.js'
import { Transcript, type UnreadAt } from './transcript.js'

const thread = restoreMessages(emptyThread(), [
	{ role: 'user', text: 'first question', messageId: 'u1' },
	{ role: 'assistant', text: 'first answer', messageId: 'a1' },
	{ role: 'user', text: 'second question', messageId: 'u2' },
	{ role: 'assistant', text: 'second answer', messageId: 'a2' },
])

const drawn = (unread?: UnreadAt) =>
	renderToStaticMarkup(createElement(Transcript, { thread, ...(unread ? { unread } : {}) }))

/** The words and lines of the markup in the order a reader meets them. */
const order = (html: string) =>
	[...html.matchAll(/first answer|second question|second answer|data-unread-line/g)]
		.map((match) => match[0])
		// Each message's words also name it in its heading.
		.filter((word, index, all) => word === 'data-unread-line' || all.indexOf(word) === index)

describe('the line before the unseen replies', () => {
	it('is not drawn when there is nothing unseen', () => {
		expect(drawn()).not.toContain('data-unread-line')
		expect(drawn({ id: 'gone', after: 'a1' })).not.toContain('data-unread-line')
	})

	it('stands before the first unseen reply, after the message it answers', () => {
		const html = drawn({ id: 'a2', after: 'a1' })
		expect(html.match(/data-unread-line/g)).toHaveLength(1)
		expect(html).toContain('role="separator" aria-label="New messages"')
		expect(order(html)).toEqual([
			'first answer',
			'second question',
			'data-unread-line',
			'second answer',
		])
	})

	it('stands between the seen and the unseen parts of one reply', () => {
		const joined = restoreMessages(emptyThread(), [
			{ role: 'user', text: 'first question', messageId: 'u1' },
			{ role: 'assistant', text: 'first answer', messageId: 'a1' },
			{ role: 'assistant', text: 'second answer', messageId: 'a2' },
		])
		const html = renderToStaticMarkup(
			createElement(Transcript, { thread: joined, unread: { id: 'a2', after: 'a1' } }),
		)
		expect(order(html)).toEqual(['first answer', 'data-unread-line', 'second answer'])
	})

	it('stands before the answer when the first thing unseen is a note folded into the work', () => {
		const noted = restoreMessages(emptyThread(), [
			{ role: 'user', text: 'first question', messageId: 'u1' },
			{ role: 'assistant', text: 'first answer', messageId: 'a1' },
			{ role: 'user', text: 'second question', messageId: 'u2' },
			{ role: 'assistant', text: 'looking now', messageId: 'n1', phase: 'commentary' },
			{ role: 'assistant', text: 'second answer', messageId: 'a2' },
		])
		const html = renderToStaticMarkup(
			createElement(Transcript, { thread: noted, unread: { id: 'n1', after: 'a1' } }),
		)
		expect(html.match(/data-unread-line/g)).toHaveLength(1)
		expect(html.indexOf('data-unread-line')).toBeLessThan(html.indexOf('second answer'))
	})

	it('stands once, before the first answer, when the person added to the same turn', () => {
		const added = { ...thread, timeline: thread.timeline.map((entry) => ({ ...entry, turn: 1 })) }
		const html = renderToStaticMarkup(
			createElement(Transcript, { thread: added, unread: { id: 'a1', after: 'u1' } }),
		)
		expect(html.match(/data-unread-line/g)).toHaveLength(1)
		expect(order(html)).toEqual([
			'data-unread-line',
			'first answer',
			'second question',
			'second answer',
		])
	})
})
