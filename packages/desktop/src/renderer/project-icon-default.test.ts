import { describe, expect, it } from 'vitest'
import { PROJECT_ICON_NAMES } from '../shared/project-settings-protocol.js'
import { DEFAULT_FOLDER_ICON, DEFAULT_PROJECT_ICON, defaultIconFor } from './project-icon-picker.js'

describe('the icon a record shows when it chose none', () => {
	it('gives a project its own icon and colour, not the folder', () => {
		expect(defaultIconFor('project')).toEqual({ name: 'project', color: 'blue' })
		expect(defaultIconFor('project').name).not.toBe('folder')
	})
	it('keeps the folder glyph for folder work and for a record with no kind', () => {
		expect(defaultIconFor('folder')).toEqual(DEFAULT_FOLDER_ICON)
		expect(defaultIconFor(undefined)).toEqual({ name: 'folder', color: 'gray' })
	})
	it('is a name the settings validator accepts', () => {
		expect(PROJECT_ICON_NAMES).toContain(DEFAULT_PROJECT_ICON.name)
	})
})
