import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PluginItem } from './plugins-list.js'
import type { PluginRow } from './plugins-view-model.js'

const row = (over: Partial<PluginRow> = {}): PluginRow => ({
	key: 'connector:calendar',
	kind: 'connector',
	name: 'calendar',
	description: '',
	ships: ['connectors'],
	origin: 'Your own settings',
	enabled: true,
	included: [],
	...over,
})
const item = (over: Partial<PluginRow>, connect?: Parameters<typeof PluginItem>[0]['connect']) =>
	renderToStaticMarkup(
		createElement(PluginItem, {
			row: row(over),
			onOpen: () => {},
			menu: [],
			...(connect ? { connect } : {}),
		}),
	)
/** What the row shows to the eye, without what only a screen reader is told. */
const seen = (html: string) =>
	html.replace(/<span class="sr-only">.*?<\/span>/g, '').replace(/<[^>]*>/g, ' ')

describe('a connector’s row', () => {
	it('says its state word', () => {
		expect(item({ connection: 'Connected' })).toContain('>Connected</span>')
		expect(item({ connection: 'Not connected' })).toContain('>Not connected</span>')
	})

	it('says only the state when it failed; the reason is on hover and read aloud', () => {
		const html = item({ badge: 'failed', note: 'No answer from the server.' })
		expect(html).toContain('>Failed</span>')
		expect(seen(html)).not.toContain('No answer from the server.')
		expect(html).toContain('title="No answer from the server."')
		expect(html).toContain('<span class="sr-only">No answer from the server.</span>')
		// Anything else that failed still writes why, which a keyboard cannot hover.
		const other = item({ kind: 'extension', badge: 'failed', note: 'It does not answer.' })
		expect(seen(other)).toContain('It does not answer.')
	})

	it('says it needs a sign-in, and offers Connect or the cancelling of one', () => {
		const html = item(
			{ badge: 'failed', signIn: true },
			{ label: 'Connect', disabled: false, onClick: () => {} },
		)
		expect(html).toContain('>Needs sign-in</span>')
		expect(html).not.toContain('>Failed</span>')
		expect(html).toContain('aria-label="Connect calendar"')
		const waiting = item({}, { label: 'Cancel sign-in', disabled: false, onClick: () => {} })
		expect(waiting).toContain('aria-label="Cancel sign-in to calendar"')
		expect(item({ connection: 'Connected' })).not.toContain('aria-label="Connect calendar"')
	})
})
