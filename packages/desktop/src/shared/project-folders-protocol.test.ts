import { describe, expect, it } from 'vitest'
import {
	PROJECT_FOLDERS_LIMIT,
	addFolderProblem,
	foldersProblem,
	orderedFolders,
	readPickFolderOptions,
	readSaveProjectInput,
	viewFromOrdered,
} from './project-folders-protocol.js'

describe('readPickFolderOptions', () => {
	it('answers the plain single-folder dialog when nothing is asked', () => {
		expect(readPickFolderOptions(undefined)).toEqual({ title: 'Add a folder', multiple: false })
	})
	it('takes a title and several folders', () => {
		expect(readPickFolderOptions({ title: 'Select Project Root', multiple: true })).toEqual({
			title: 'Select Project Root',
			multiple: true,
		})
	})
	it('refuses what is not an option', () => {
		expect(() => readPickFolderOptions('x')).toThrow()
		expect(() => readPickFolderOptions({ multiple: 'yes' })).toThrow()
		expect(() => readPickFolderOptions({ title: 'x'.repeat(500) })).toThrow()
	})
})

describe('readSaveProjectInput', () => {
	it('keeps the name and the folders as sent', () => {
		expect(readSaveProjectInput({ name: 'A', folders: ['/a', '/b'] })).toEqual({
			name: 'A',
			folders: ['/a', '/b'],
		})
	})
	it('refuses no folders, too many, and non-text', () => {
		expect(() => readSaveProjectInput({ name: 'A', folders: [] })).toThrow('at least one')
		expect(() =>
			readSaveProjectInput({
				name: 'A',
				folders: Array.from({ length: PROJECT_FOLDERS_LIMIT + 1 }, (_, i) => `/f${i}`),
			}),
		).toThrow('at most')
		expect(() => readSaveProjectInput({ name: 'A', folders: [1] })).toThrow('full path')
		expect(() => readSaveProjectInput({ name: 3, folders: ['/a'] })).toThrow('name')
		expect(() => readSaveProjectInput(null)).toThrow()
	})
})

describe('folder lists', () => {
	it('refuses the same folder twice, one inside another, and one that holds another', () => {
		expect(addFolderProblem(['/a'], '/a', false)).toMatch('already')
		expect(addFolderProblem(['/a'], '/a/', false)).toMatch('already')
		expect(addFolderProblem(['/a'], '/a/b', false)).toMatch('inside')
		expect(addFolderProblem(['/a/b'], '/a', false)).toMatch('holds')
		expect(addFolderProblem(['/a'], '/ab', false)).toBeUndefined()
	})
	it('folds case only where the file system does', () => {
		expect(addFolderProblem(['C:\\Work'], 'c:\\work', true)).toMatch('already')
		expect(addFolderProblem(['/Work'], '/work', false)).toBeUndefined()
	})
	it('keeps the project folder in the list', () => {
		expect(foldersProblem('/a', ['/b'], false)).toMatch('stays in the list')
		expect(foldersProblem('/a', ['/b', '/a'], false)).toBeUndefined()
		expect(foldersProblem('/a', [], false)).toMatch('at least one')
	})
	it('lists the primary first and keeps the project id-bearing folder as root', () => {
		const view = viewFromOrdered('/a', ['/b', '/a', '/c'])
		expect(view).toEqual({ root: '/a', primary: '/b', extra: ['/b', '/c'] })
		expect(orderedFolders(view)).toEqual(['/b', '/a', '/c'])
		expect(orderedFolders(viewFromOrdered('/a', ['/a']))).toEqual(['/a'])
	})
})
