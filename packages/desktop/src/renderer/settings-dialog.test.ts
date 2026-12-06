import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
	SUMMARY_LENGTH,
	SettingsSectionHeader,
	TextSummary,
	summarizeText,
} from './settings-dialog.js'

// Owner decision (2026-12-06): a section's actions sit on its title row, and a long text is a
// summary row with an Edit button; the box and the forms open in a dialog.
describe('a section header', () => {
	it('puts the title and its actions in one row, the actions after the title', () => {
		const html = renderToStaticMarkup(
			createElement(SettingsSectionHeader, {
				title: 'Providers',
				actions: createElement('button', { type: 'button' }, 'Add endpoint'),
			}),
		)
		expect(html).toContain('class="settings-section-header"')
		expect(html.indexOf('Providers')).toBeLessThan(html.indexOf('Add endpoint'))
		expect(html).toContain('class="settings-section-actions"')
	})

	it('draws no actions box when there is nothing to do', () => {
		const html = renderToStaticMarkup(createElement(SettingsSectionHeader, { title: 'Providers' }))
		expect(html).not.toContain('settings-section-actions')
	})
})

describe('the summary of a text', () => {
	it('says Not set for an empty text and shortens a long one to a single line', () => {
		expect(summarizeText('')).toBe('Not set')
		expect(summarizeText('  \n ')).toBe('Not set')
		expect(summarizeText('short\n\nplain   words')).toBe('short plain words')
		const long = summarizeText('word '.repeat(60))
		expect(long.length).toBeLessThanOrEqual(SUMMARY_LENGTH)
		expect(long.endsWith('…')).toBe(true)
	})

	it('is a row with an Edit button and no open text box', () => {
		const html = renderToStaticMarkup(
			createElement(TextSummary, {
				label: 'Output style',
				text: '',
				description: 'How replies read.',
				saveText: async () => true,
			}),
		)
		expect(html).toContain('Not set')
		expect(html).toContain('aria-label="Edit Output style"')
		expect(html).not.toContain('<textarea')
		expect(html).not.toContain('role="dialog"')
	})
})
