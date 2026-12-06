import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	MOST_PROJECT_FOLDERS,
	projectFoldersFor,
	resolveProjectFolders,
	setProjectFolders,
} from './desktop-project-folders.js'

const made = () => mkdtempSync(join(tmpdir(), 'namzu-folders-'))

describe('the folders a project carries', () => {
	it('keeps real, absolute folders and drops one inside the project folder', () => {
		const root = made()
		const other = made()
		const inner = join(root, 'inner')
		mkdirSync(inner)
		expect(resolveProjectFolders(root, [other, inner, other])).toEqual([other])
	})
	it('refuses a relative path, a missing folder, a file and too many', () => {
		const root = made()
		const file = join(made(), 'f.txt')
		writeFileSync(file, 'x')
		expect(() => resolveProjectFolders(root, ['rel'])).toThrow('full path')
		expect(() => resolveProjectFolders(root, [join(root, 'nope')])).toThrow('does not exist')
		expect(() => resolveProjectFolders(root, [file])).toThrow('not a folder')
		expect(() =>
			resolveProjectFolders(
				root,
				Array.from({ length: MOST_PROJECT_FOLDERS + 1 }, () => root),
			),
		).toThrow('at most')
	})
	it('resolves a link to the folder it points at', () => {
		const root = made()
		const target = made()
		const link = join(made(), 'link')
		symlinkSync(target, link)
		expect(resolveProjectFolders(root, [link])).toEqual([target])
	})
	it('hands a conversation the folders set for its project, and none after they are cleared', () => {
		const root = made()
		const other = made()
		expect(projectFoldersFor(root)).toEqual([])
		setProjectFolders(root, [other])
		expect(projectFoldersFor(root)).toEqual([other])
		setProjectFolders(root, [])
		expect(projectFoldersFor(root)).toEqual([])
	})
})
