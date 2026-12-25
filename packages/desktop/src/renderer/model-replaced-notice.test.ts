import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ModelReplacedNotice } from './model-replaced-notice.js'

const draw = (props: Parameters<typeof ModelReplacedNotice>[0]) =>
	renderToStaticMarkup(createElement(ModelReplacedNotice, props))

it('offers only the ways on it is given, and is not the card at the top of the pane', () => {
	const bare = draw({ text: 'Ollama isn’t running.' })
	expect(bare).toContain('Ollama isn’t running.')
	expect(bare).not.toContain('<button')
	expect(bare).not.toContain('connection-error')

	const full = draw({
		text: 'x',
		onSignIn: () => {},
		onSwitch: () => {},
		onDismiss: () => {},
	})
	expect(full).toContain('Sign in')
	expect(full).toContain('Switch model')
	expect(full).toContain('aria-label="Dismiss"')
})
