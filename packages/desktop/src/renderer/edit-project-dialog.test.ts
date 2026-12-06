import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PROJECT_ROOT_PICK_TITLE } from '../shared/project-folders-protocol.js'
import { EDIT_PROJECT_COPY, EditProjectDialog } from './edit-project-dialog.js'
import { onOpenEditProject, openEditProject } from './edit-project-open.js'

describe('EditProjectDialog', () => {
	it('uses the words of the dialog and the native folder title', () => {
		expect(EDIT_PROJECT_COPY.title).toBe('Edit project')
		expect(EDIT_PROJECT_COPY.foldersLabel).toBe('Source folders')
		expect(EDIT_PROJECT_COPY.add).toBe('Add folder')
		expect(EDIT_PROJECT_COPY.remove).toBe('Remove local project')
		expect(EDIT_PROJECT_COPY.saveFailed).toBe('Failed to save project')
		expect(PROJECT_ROOT_PICK_TITLE).toBe('Select Project Root')
	})
	it('renders as nothing outside a browser (portal) without throwing', () => {
		const html = renderToStaticMarkup(
			createElement(EditProjectDialog, {
				project: { id: 'p', path: '/a', name: 'A', trusted: true, status: 'ready' },
				api: {},
				onClose: () => undefined,
				onSaved: () => undefined,
				onRemove: () => undefined,
				returnFocus: () => null,
			}),
		)
		expect(html).toBe('')
	})
})

describe('openEditProject', () => {
	it('reaches the listener and stops after it is taken away', () => {
		const seen: string[] = []
		const off = onOpenEditProject((id) => seen.push(id))
		openEditProject('p1')
		off()
		openEditProject('p2')
		expect(seen).toEqual(['p1'])
	})
})
