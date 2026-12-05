import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
	NEW_PROJECT_TIP,
	NewProjectScreen,
	dragCarriesFiles,
	nameMessage,
} from './new-project-screen.js'

const render = (pickFolder?: () => Promise<null>) =>
	renderToStaticMarkup(
		createElement(NewProjectScreen, {
			onCreate: async () => undefined,
			onCancel: () => undefined,
			pickFolder,
		}),
	)

describe('new project screen', () => {
	it('shows the form fields in order with the example name, the tip and a disabled Create', () => {
		const html = render(async () => null)
		const order = [
			'New project',
			'Project name',
			'placeholder="Copenhagen Trip"',
			'What do you want to work on?',
			'Source folders',
			'Add',
			NEW_PROJECT_TIP,
			'Create project',
			'Cancel',
		].map((text) => html.indexOf(text))
		expect(order.every((index) => index >= 0)).toBe(true)
		expect([...order].sort((a, b) => a - b)).toEqual(order)
		expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Create project/)
		expect(html).not.toContain('Default memory')
	})
	it('has no folder button when the host cannot pick one', () => {
		expect(render()).not.toContain('>Add<')
	})
	it('keeps the picture decorative', () => {
		const html = render()
		expect(html).toMatch(/class="new-project-card" aria-hidden="true"/)
		expect(html).toContain('alt=""')
	})
	it('shows a name problem only once the field was touched', () => {
		expect(nameMessage('', false)).toBeUndefined()
		expect(nameMessage('', true)).toBe('Give the project a name.')
		expect(nameMessage('Trip', true)).toBeUndefined()
	})
	it('lights the folder box only for a drag of files', () => {
		expect(dragCarriesFiles(['Files'])).toBe(true)
		expect(dragCarriesFiles(['text/plain'])).toBe(false)
		expect(dragCarriesFiles(undefined)).toBe(false)
	})
})
