import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { watchMessage } from '../main/pr-watch.js'
import { applyEvent, emptyThread } from '../shared/projection.js'
import type { ChatMessage, DesktopEvent } from '../shared/protocol.js'
import { PrNews, isPrNews, prNewsLine } from './pr-news.js'
import { lastMessagePreview } from './sidebar-hover-card.js'

const items = [
	{ key: 'c', heading: 'checks' as const, text: '- test' },
	{ key: 'r1', heading: 'comments' as const, text: '- here, a:\n  > first' },
	{ key: 'r2', heading: 'comments' as const, text: '- there, b:\n  > second' },
]

/** The message of the watch as the window holds it, live or read back from the saved one. */
function told(): ChatMessage {
	const { message, notice } = watchMessage(12, items)
	return { role: 'user', text: message, notice }
}

describe('the watch’s news', () => {
	it('is named once for each kind, without the number or the people', () => {
		const message = told()
		expect(message.notice).toEqual({ kind: 'pull-request', news: ['checks', 'comments'] })
		expect(prNewsLine(message.notice as NonNullable<ChatMessage['notice']>)).toBe(
			'Checks failed · Review comments',
		)
		expect(prNewsLine({ kind: 'pull-request', news: ['conflicts'] })).toBe('Merge conflict')
		expect(prNewsLine({ kind: 'pull-request', news: ['later'] })).toBe('News from the pull request')
	})

	it('is one line in the transcript, not the words the model was given', () => {
		const message = told()
		if (!isPrNews(message)) throw new Error('not drawn as news')
		const drawn = renderToStaticMarkup(createElement(PrNews, { message }))
		expect(drawn).toContain('Checks failed · Review comments')
		expect(drawn).not.toContain('sent by the watch')
	})

	it('stays with the message through the live event', () => {
		const { message, notice } = watchMessage(12, items)
		const thread = applyEvent(emptyThread(), {
			kind: 'prompt',
			sessionId: 'chat',
			prompt: message,
			notice,
			messageId: 'live:1',
		} as DesktopEvent)
		const [row] = thread.messages
		expect(row?.text).toBe(message)
		expect(row && isPrNews(row)).toBe(true)
	})

	it('leaves a message without the mark as the person’s words', () => {
		const { message } = watchMessage(12, items)
		expect(isPrNews({ role: 'user', text: message })).toBe(false)
	})

	it('leaves one that did not go as a message, which says so', () => {
		expect(isPrNews({ ...told(), unsent: true })).toBe(false)
	})

	it('is what the sidebar card names, with no "You:"', () => {
		expect(lastMessagePreview([told()])).toBe('Checks failed · Review comments')
	})
})
