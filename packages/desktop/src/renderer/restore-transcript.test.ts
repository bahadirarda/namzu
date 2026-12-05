import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { RestoreTranscript } from './restore-transcript.js'

it('draws the saved messages read only with the composer waiting for the engine', () => {
	const html = renderToStaticMarkup(
		createElement(RestoreTranscript, {
			snapshot: {
				v: 1,
				sessionId: 's',
				projectId: 'p',
				savedAt: 1,
				messages: [
					{ role: 'user', text: 'What is in this folder?' },
					{ role: 'assistant', text: 'Two files.' },
				],
			},
		}),
	)
	// The same date line, lane, bubble and box the live transcript draws, so the swap moves nothing.
	expect(html).toContain('transcript-date-separator')
	expect(html).toContain('normal-transcript')
	expect(html).toContain('message-bubble')
	expect(html).toContain('composer-row')
	expect(html).not.toContain('Saved messages')
	expect(html).toContain('What is in this folder?')
	expect(html).toContain('Two files.')
	expect(html).toContain('Connecting…')
	expect(html).toContain('aria-disabled="true"')
	expect(html).not.toContain('<textarea')
})
