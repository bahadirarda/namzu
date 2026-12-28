// The review a person is writing in the pull request panel: it is held apart from the panel, so a
// panel drawn anew shows it, and a quit asks about it until it is sent or cancelled.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { ComposerPrPanel } from './composer-pr-panel.js'
import { reviewDrafts } from './pr-actions.js'
import { unsavedWorkPage } from './unsaved-work.js'

const url = 'https://github.com/acme/shop/pull/7'
afterEach(() => reviewDrafts.set(url, undefined))

/** The panel as it is drawn when it is opened: the read is there, nothing else is its own yet. */
const panel = () =>
	renderToStaticMarkup(
		createElement(ComposerPrPanel, {
			number: 7,
			said: '',
			panel: {
				read: {
					state: 'ready',
					review: {
						ok: true,
						number: 7,
						url,
						failing: [],
						running: 0,
						threads: [],
						standing: { state: 'open', draft: false, head: 'a'.repeat(40), base: 'main' },
					},
					chosen: new Set<string>(),
				},
				load: () => {},
				choose: () => {},
			},
			control: {
				read: async () => ({ ok: false as const, reason: '' }),
				openLink: () => {},
				act: async () => ({ ok: true as const }),
			},
			fixDisabled: false,
			onOpen: () => {},
			onFix: () => true,
		}),
	)

it('shows the review being written whenever the panel is drawn, until it is cancelled', () => {
	expect(panel()).not.toContain('aria-label="Review changes"')

	reviewDrafts.set(url, { verdict: 'request_changes', body: 'The total is off by one.' })
	const drawn = panel()
	expect(drawn).toContain('The total is off by one.')
	expect(drawn).toMatch(/type="radio"[^>]*checked=""[^>]*\/>Request changes/u)
	expect(unsavedWorkPage.list()).toEqual([{ what: 'A review of a pull request', savable: false }])

	reviewDrafts.set(url, undefined)
	expect(panel()).not.toContain('The total is off by one.')
	expect(unsavedWorkPage.list()).toEqual([])
})

it('asks about no empty review, and holds a sent one as on its way', () => {
	reviewDrafts.set(url, { verdict: 'comment', body: '  ' })
	expect(unsavedWorkPage.list()).toEqual([])

	reviewDrafts.set(url, { verdict: 'comment', body: 'Why?', sending: true })
	expect(panel()).toContain('Submitting…')
})
