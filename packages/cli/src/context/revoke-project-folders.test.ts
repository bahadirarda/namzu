import { describe, expect, it } from 'vitest'
import { dropRevokedProjectFolders } from './directories.js'

describe('a folder the app took away from the project', () => {
	it('leaves an open conversation at its next turn, and only the folders the app gave', () => {
		const directories = ['/data/a', '/data/b', '/typed/by-person']
		const given = new Set(['/data/a', '/data/b'])
		const removed = dropRevokedProjectFolders(directories, given, ['/data/b'])
		expect(removed).toEqual(['/data/a'])
		expect(directories).toEqual(['/data/b', '/typed/by-person'])
		expect([...given]).toEqual(['/data/b'])
	})
	it('does nothing while the list is unchanged, and never adds a folder', () => {
		const directories = ['/data/a']
		const given = new Set(['/data/a'])
		expect(dropRevokedProjectFolders(directories, given, ['/data/a', '/data/new'])).toEqual([])
		expect(directories).toEqual(['/data/a'])
	})
	it('takes every folder away when the app says the list is empty', () => {
		const directories = ['/data/a']
		const given = new Set(['/data/a'])
		dropRevokedProjectFolders(directories, given, [])
		expect(directories).toEqual([])
	})
})
