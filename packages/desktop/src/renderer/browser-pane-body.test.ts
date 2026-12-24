import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { BrowserBody } from './pane-bodies.js'

it('names the file on every download control', () => {
	const html = renderToStaticMarkup(
		createElement(BrowserBody, {
			browser: {
				act: () => undefined,
				state: {
					sessionId: 'a',
					tabs: [],
					downloads: [
						{ id: '1', name: 'one.zip', state: 'progressing', received: 0, total: 0 },
						{ id: '2', name: 'two.zip', state: 'done', received: 2, total: 2 },
					],
				},
			},
		}),
	)
	for (const name of [
		'Stop downloading one.zip',
		'Show two.zip in folder',
		'Remove two.zip from list',
	])
		expect(html).toContain(`aria-label="${name}"`)
	// Only the finished file is announced.
	expect(html.match(/<output class="sr-only">([^<]*)<\/output>/g)).toEqual([
		'<output class="sr-only"></output>',
		'<output class="sr-only">two.zip downloaded</output>',
	])
})
