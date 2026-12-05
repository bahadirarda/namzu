import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { RestoreTranscript } from './restore-transcript.js'

it('draws the saved messages read only with the composer waiting for the engine', () => {
	const html = renderToStaticMarkup(
		<RestoreTranscript
			snapshot={{
				v: 1,
				sessionId: 's',
				projectId: 'p',
				savedAt: 1,
				messages: [
					{ role: 'user', text: 'What is in this folder?' },
					{ role: 'assistant', text: 'Two files.' },
				],
			}}
		/>,
	)
	expect(html).toContain('Saved messages')
	expect(html).toContain('What is in this folder?')
	expect(html).toContain('Two files.')
	expect(html).toContain('Connecting…')
	expect(html).toContain('aria-disabled="true"')
	expect(html).not.toContain('<textarea')
})
