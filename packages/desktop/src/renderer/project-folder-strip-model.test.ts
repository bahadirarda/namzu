import { describe, expect, it } from 'vitest'
import { NO_FOLDER_LABEL, folderChip, showNoFolderCard } from './project-folder-strip-model.js'

describe('the folder chip', () => {
	it('names the folder of a folder project', () => {
		expect(folderChip({ path: '/work/site' })).toEqual({
			label: 'site',
			title: '/work/site',
			empty: false,
		})
	})
	it('counts the folders given besides the project’s own', () => {
		const chip = folderChip(
			{ path: 'C:\\work\\site' },
			{ folders: [{ path: '/data/a' }, { path: '/data/b' }] },
		)
		expect(chip.label).toBe('site +2')
	})
	it('says there is no folder for a project that has none', () => {
		expect(folderChip({ path: '/h/.namzu/projects/x/files', folderless: true })).toEqual({
			label: NO_FOLDER_LABEL,
			empty: true,
		})
	})
	it('names the first folder once a folderless project was given one', () => {
		const chip = folderChip(
			{ path: '/h/.namzu/projects/x/files', folderless: true },
			{ folders: [{ path: '/data/notes' }, { path: '/data/more' }] },
		)
		expect(chip).toMatchObject({ label: 'notes +1', empty: false })
	})
})

describe('the No folder yet card', () => {
	it('is drawn for a folderless project with no folder, and goes once one is given', () => {
		expect(showNoFolderCard({ folderless: true })).toBe(true)
		expect(showNoFolderCard({ folderless: true }, { folders: [] })).toBe(true)
		expect(showNoFolderCard({ folderless: true }, { folders: [{ path: '/data/notes' }] })).toBe(
			false,
		)
	})
	it('is never drawn for a folder project', () => {
		expect(showNoFolderCard({})).toBe(false)
	})
})
