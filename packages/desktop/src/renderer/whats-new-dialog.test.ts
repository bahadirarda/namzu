import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { WhatsNewDialog } from './whats-new-dialog.js'

// The dialog's parts are drawn in place: a portal draws nothing without a page.
vi.mock('@base-ui/react/dialog', async () => {
	const { createElement, Fragment } = await import('react')
	const part = ({ children }: { children?: unknown }) =>
		createElement(Fragment, null, children as never)
	return {
		Dialog: {
			Root: part,
			Portal: part,
			Backdrop: part,
			Viewport: part,
			Popup: part,
			Title: part,
			Close: part,
		},
	}
})

const draw = (notes: string) =>
	renderToStaticMarkup(
		createElement(WhatsNewDialog, { open: true, onOpenChange: () => {}, version: '1.2.0', notes }),
	)

it('shows the notes of the installed version under its number', () => {
	const html = draw('- A new thing.')
	expect(html).toContain('Version 1.2.0')
	expect(html).toContain('A new thing.')
})

it('says so when the version has no notes', () => {
	expect(draw('')).toContain('No notes for this version yet.')
})
