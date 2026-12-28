import { type ReactNode, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { RewindMessageAction } from './message-actions.js'

// The popup only exists once opened: draw every part in place to read what the menu holds.
vi.mock('@base-ui/react/menu', () => {
	const part = ({ children }: { children?: ReactNode }) => createElement('div', null, children)
	return {
		Menu: { Root: part, Trigger: part, Portal: part, Positioner: part, Popup: part, Item: part },
	}
})

const menu = (conversationReason?: string) =>
	renderToStaticMarkup(
		createElement(RewindMessageAction, {
			onRestore: () => {},
			disabled: false,
			conversationReason,
		}),
	)

it('offers the files, the conversation and both', () => {
	for (const label of ['Restore code', 'Restore conversation', 'Both'])
		expect(menu()).toContain(`>${label}<`)
})

it('offers only the files where the conversation cannot go back', () => {
	const html = menu('This conversation was shortened after that message.')
	expect(html).toContain('>Restore code<')
	expect(html).not.toContain('>Restore conversation<')
	expect(html).not.toContain('>Both<')
})
