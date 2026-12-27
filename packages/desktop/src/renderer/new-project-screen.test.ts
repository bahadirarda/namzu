import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
	NewProjectForm,
	dragCarriesFiles,
	nameMessage,
	replaceMainFolder,
} from './new-project-screen.js'

const render = (pickFolder?: () => Promise<null>) =>
	renderToStaticMarkup(
		// The dialog is drawn in a portal, which a static render leaves empty: its form is what is read.
		createElement(NewProjectForm, {
			onCreate: async () => undefined,
			onCancel: () => undefined,
			pickFolder,
		}),
	)

describe('new project screen', () => {
	it('shows the form fields in order with the example name and a disabled Create', () => {
		const html = render(async () => null)
		const order = [
			'New project',
			'Project name',
			'placeholder="Copenhagen Trip"',
			'Goal',
			'Source folders',
			'Add',
			'Cancel',
			'Create project',
		].map((text) => html.indexOf(text))
		expect(order.every((index) => index >= 0)).toBe(true)
		expect([...order].sort((a, b) => a - b)).toEqual(order)
		expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Create project/)
		expect(html).not.toContain('Default memory')
	})
	it('has no folder button when the host cannot pick one', () => {
		expect(render()).not.toContain('>Add<')
	})
	it('is the form alone, with no picture', () => {
		const html = render()
		expect(html).not.toContain('<img')
		expect(html).toContain('id="new-project-heading"')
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
	it('takes another folder in place of the main one and keeps the further ones', () => {
		const folder = (name: string) => ({ name, path: `/p/${name}` })
		const before = { added: [folder('home'), folder('notes')], asking: [folder('photos')] }
		expect(replaceMainFolder(before, folder('work'))).toEqual({
			added: [folder('work'), folder('notes')],
			asking: [folder('photos')],
		})
		// One already further down or still asking becomes the main one, listed once.
		expect(replaceMainFolder(before, folder('notes'))).toEqual({
			added: [folder('notes')],
			asking: [folder('photos')],
		})
		expect(replaceMainFolder(before, folder('photos'))).toEqual({
			added: [folder('photos'), folder('notes')],
			asking: [],
		})
	})
})
