import { describe, expect, it } from 'vitest'
import {
	addFolders,
	draftFromView,
	folderLabel,
	isDirty,
	makePrimary,
	removeFolder,
} from './edit-project-model.js'

const start = draftFromView('Site', { root: '/work/site', primary: '/work/site', extra: [] })

describe('the Edit project draft', () => {
	it('starts with the project folder as primary', () => {
		expect(start.folders).toEqual(['/work/site'])
		expect(isDirty(start, start)).toBe(false)
	})
	it('adds the folders the dialog returned and says why one was left out', () => {
		const result = addFolders(start, ['/work/docs', '/work/site', '/work/site/src'], false)
		expect(result.draft.folders).toEqual(['/work/site', '/work/docs'])
		expect(result.problems).toEqual([
			'site: This folder is already in the project.',
			'src: This folder is inside a folder the project already has.',
		])
	})
	it('makes a folder primary by moving it to the front, and back again', () => {
		const two = addFolders(start, ['/work/docs'], false).draft
		const swapped = makePrimary(two, '/work/docs')
		expect(swapped.folders).toEqual(['/work/docs', '/work/site'])
		expect(makePrimary(swapped, '/work/site').folders).toEqual(['/work/site', '/work/docs'])
		expect(makePrimary(two, '/elsewhere')).toBe(two)
		expect(isDirty(swapped, two)).toBe(true)
	})
	it('removes an extra folder but never the project folder', () => {
		const two = addFolders(start, ['/work/docs'], false).draft
		expect(removeFolder(two, '/work/docs', '/work/site', false).folders).toEqual(['/work/site'])
		expect(removeFolder(two, '/work/site', '/work/site', false)).toBe(two)
	})
	it('notices a changed name', () => {
		expect(isDirty({ ...start, name: ' Site ' }, start)).toBe(false)
		expect(isDirty({ ...start, name: 'Shop' }, start)).toBe(true)
	})
	it('labels a folder by its last part, on either kind of path', () => {
		expect(folderLabel('/a/b/')).toBe('b')
		expect(folderLabel('C:\\Users\\me\\proj')).toBe('proj')
		expect(folderLabel('/')).toBe('/')
	})
})
