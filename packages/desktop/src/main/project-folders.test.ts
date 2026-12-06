import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ProjectFolderStore, checkFolders } from './project-folders.js'

const scratch = () => mkdtempSync(join(tmpdir(), 'namzu-pf-'))

describe('ProjectFolderStore', () => {
	it('answers only the project folder when nothing was saved', () => {
		const store = new ProjectFolderStore(join(scratch(), 'p.json'))
		expect(store.view('/a')).toEqual({ root: '/a', primary: '/a', extra: [] })
		expect(store.extra('/a')).toEqual([])
	})
	it('keeps the project folder as the root when another becomes primary', () => {
		const file = join(scratch(), 'p.json')
		const store = new ProjectFolderStore(file)
		store.set('/a', ['/b', '/a', '/c'])
		const again = new ProjectFolderStore(file)
		expect(again.view('/a')).toEqual({ root: '/a', primary: '/b', extra: ['/b', '/c'] })
		expect(again.extra('/a')).toEqual(['/b', '/c'])
	})
	it('forgets a record when only the project folder is left', () => {
		const file = join(scratch(), 'p.json')
		const store = new ProjectFolderStore(file)
		store.set('/a', ['/a', '/b'])
		store.set('/a', ['/a'])
		expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({})
	})
	it('follows a project folder that moved', () => {
		const store = new ProjectFolderStore(join(scratch(), 'p.json'))
		store.set('/a', ['/a', '/b'])
		store.move('/a', '/z')
		expect(store.view('/z')).toEqual({ root: '/z', primary: '/z', extra: ['/b'] })
		expect(store.extra('/a')).toEqual([])
	})
	it('moves a damaged file aside and starts empty', () => {
		const dir = scratch()
		const file = join(dir, 'p.json')
		writeFileSync(file, '{ not json')
		const damaged = vi.fn()
		const store = new ProjectFolderStore(file, { onDamaged: damaged })
		expect(damaged).toHaveBeenCalledWith(true)
		expect(store.extra('/a')).toEqual([])
		expect(readFileSync(`${file}.damaged`, 'utf8')).toBe('{ not json')
	})
})

describe('checkFolders', () => {
	it('accepts folders that exist', async () => {
		const root = scratch()
		const other = scratch()
		await expect(checkFolders(root, [root, other], false)).resolves.toBeUndefined()
	})
	it('refuses a folder that is gone, a file, a repeat and a list without the project folder', async () => {
		const root = scratch()
		const file = join(root, 'f.txt')
		writeFileSync(file, 'x')
		const gone = join(scratch(), 'nope')
		await expect(checkFolders(root, [root, gone], false)).rejects.toThrow('not there any more')
		const other = scratch()
		const f = join(other, 'f.txt')
		writeFileSync(f, 'x')
		await expect(checkFolders(root, [root, f], false)).rejects.toThrow('not a folder')
		await expect(checkFolders(root, [root, root], false)).rejects.toThrow('already')
		await expect(checkFolders(root, [other], false)).rejects.toThrow('stays in the list')
		const inner = join(root, 'inner')
		mkdirSync(inner)
		await expect(checkFolders(root, [root, inner], false)).rejects.toThrow('inside')
	})
})
