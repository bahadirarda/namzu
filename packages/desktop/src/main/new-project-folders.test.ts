import { describe, expect, it } from 'vitest'
import {
	createNewProjectFolders,
	furtherProjectFolders,
	readNewProjectInput,
} from './new-project-folders.js'

const folders = () => createNewProjectFolders(async (path) => !path.endsWith('.txt'))
const root = process.platform === 'win32' ? 'C:\\Work' : '/work'
const a = `${root}${process.platform === 'win32' ? '\\' : '/'}trip`

describe('new project folders', () => {
	it('remembers a chosen folder and gives back its name', async () => {
		const list = folders()
		expect(await list.remember('w1', a)).toEqual({ path: a, name: 'trip' })
		expect(list.take('w1', [a])).toEqual([a])
	})
	it('refuses a relative path, a file and a non-string', async () => {
		const list = folders()
		await expect(list.remember('w1', 'trip')).rejects.toThrow('Choose a folder.')
		await expect(list.remember('w1', `${a}.txt`)).rejects.toThrow('That is not a folder.')
		await expect(list.remember('w1', 3)).rejects.toThrow('Choose a folder.')
	})
	it('takes only a folder this window chose, never one from another window or made up', async () => {
		const list = folders()
		await list.remember('w1', a)
		expect(() => list.take('w2', [a])).toThrow('Choose the folder again.')
		expect(() => list.take('w1', [`${a}2`])).toThrow('Choose the folder again.')
		expect(() => list.take('w1', [7])).toThrow('Choose the folder again.')
	})
	it('forgets a folder after its create and a window that closed', async () => {
		const list = folders()
		await list.remember('w1', a)
		list.forget('w1', [a])
		expect(() => list.take('w1', [a])).toThrow()
		await list.remember('w1', a)
		list.closeWindow('w1')
		expect(() => list.take('w1', [a])).toThrow()
	})
	it('keeps the last few per window', async () => {
		const list = folders()
		const sep = process.platform === 'win32' ? '\\' : '/'
		for (let n = 0; n < 12; n++) await list.remember('w1', `${root}${sep}f${n}`)
		expect(() => list.take('w1', [`${root}${sep}f0`])).toThrow()
		expect(list.take('w1', [`${root}${sep}f11`])).toHaveLength(1)
	})
})

describe('readNewProjectInput', () => {
	it('trims the name and the instructions and defaults the rest', () => {
		expect(readNewProjectInput({ name: '  Trip ', brief: ' Plan. ' })).toEqual({
			name: 'Trip',
			brief: 'Plan.',
			folders: [],
		})
	})
	it('carries a picked icon and colour, and refuses one that is not ours', () => {
		expect(
			readNewProjectInput({ name: 'Trip', icon: { name: 'bolt', color: 'orange' } }).icon,
		).toEqual({ name: 'bolt', color: 'orange' })
		expect(readNewProjectInput({ name: 'Trip' })).not.toHaveProperty('icon')
		expect(() =>
			readNewProjectInput({ name: 'Trip', icon: { name: 'x', color: 'orange' } }),
		).toThrow('Invalid project.')
		expect(() => readNewProjectInput({ name: 'Trip', icon: 'bolt' })).toThrow('Invalid project.')
	})
	it('says in plain words what is wrong with the name', () => {
		expect(() => readNewProjectInput({ name: '   ' })).toThrow('Give the project a name.')
		expect(() => readNewProjectInput({ name: 'x'.repeat(81) })).toThrow(/80 characters/)
		expect(() => readNewProjectInput({})).toThrow('Give the project a name.')
	})
	it('refuses a shape the form never sends', () => {
		expect(() => readNewProjectInput(null)).toThrow('Invalid project.')
		expect(() => readNewProjectInput({ name: 'a', brief: 3 })).toThrow('Invalid project.')
		expect(readNewProjectInput({ name: 'a', folders: ['/a', '/b'] }).folders).toEqual(['/a', '/b'])
		expect(() =>
			readNewProjectInput({ name: 'a', folders: Array.from({ length: 9 }, (_, n) => `/f${n}`) }),
		).toThrow('Invalid project.')
		expect(() => readNewProjectInput({ name: 'a', brief: 'x'.repeat(2001) })).toThrow(/2000/)
	})
})

describe('the folders after the first', () => {
	const deps = {
		canonical: async (path: string) => path,
		broad: (path: string) => path === '/home',
		caseInsensitive: false,
	}
	it('are the ones the project is also given, resolved first', async () => {
		expect(await furtherProjectFolders(['/work/a'], deps)).toEqual([])
		expect(
			await furtherProjectFolders(['/work/a', '/link'], {
				...deps,
				canonical: async (path) => (path === '/link' ? '/data/real' : path),
			}),
		).toEqual(['/data/real'])
	})
	it('are refused when broad, or when one folder holds another', async () => {
		await expect(furtherProjectFolders(['/work/a', '/home'], deps)).rejects.toThrow('too broad')
		await expect(furtherProjectFolders(['/work/a', '/work/a/inner'], deps)).rejects.toThrow(
			'overlap',
		)
		await expect(furtherProjectFolders(['/work/a/inner', '/work/a'], deps)).rejects.toThrow(
			'overlap',
		)
	})
})
