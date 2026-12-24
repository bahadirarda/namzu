import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TurnHeading, headingExcerpt, sentWho } from './turn-heading.js'

describe('the heading a screen reader meets at each message', () => {
	it('says who wrote it and how it begins, and is not drawn', () => {
		expect(
			renderToStaticMarkup(createElement(TurnHeading, { id: 'h', who: 'You said', text: 'Hello' })),
		).toBe('<h2 id="h" data-turn-heading="" class="sr-only select-none">You said: Hello</h2>')
		expect(
			renderToStaticMarkup(createElement(TurnHeading, { id: 'h', who: 'Your files' })),
		).toContain('>Your files<')
	})

	it('reads the words without the marks they are dressed in', () => {
		expect(headingExcerpt('## A **bold** [link](https://example.com)\n- and `code`')).toBe(
			'A bold link and code',
		)
	})

	it('cuts a long message at a word', () => {
		const excerpt = headingExcerpt('word '.repeat(60))
		expect(excerpt.endsWith('word…')).toBe(true)
		expect(excerpt.length).toBeLessThanOrEqual(81)
	})

	it('claims no sending for files alone or for a message that was not sent', () => {
		expect(sentWho({ text: 'hi' })).toBe('You said')
		expect(sentWho({ text: '  ' })).toBe('Your files')
		expect(sentWho({ text: 'hi', unsent: true }, 'Namzu said')).toBe('Not sent')
		expect(sentWho({ text: 'hi' }, 'Namzu said')).toBe('Namzu said')
	})
})
