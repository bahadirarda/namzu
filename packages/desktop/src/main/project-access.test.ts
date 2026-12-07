import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProjectAccess } from './project-access.js'

function setup() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-project-access-'))
	const folder = (name: string) => {
		const path = join(root, name)
		mkdirSync(path, { recursive: true })
		return path
	}
	const home = folder('home')
	const access = new ProjectAccess(join(root, 'access.json'), {
		env: { platform: 'linux', home, env: {} },
	})
	return { root, folder, access, home, file: join(root, 'access.json') }
}

describe('what a project may use without asking', () => {
	it('starts with the computer on and no folders', () => {
		const { access } = setup()
		expect(access.view('p')).toEqual({ computer: true, folders: [] })
		expect(access.computerAllowed('p')).toBe(true)
	})
	it('turns the computer off and on, per project, and keeps it across a restart', () => {
		const { access, file } = setup()
		access.setComputer('p', false)
		expect(access.computerAllowed('p')).toBe(false)
		expect(access.computerAllowed('other')).toBe(true)
		expect(new ProjectAccess(file).computerAllowed('p')).toBe(false)
		access.setComputer('p', true)
		expect(new ProjectAccess(file).view('p').computer).toBe(true)
		expect(() => access.setComputer('p', 'no')).toThrow()
	})
	it('adds a picked folder, lists it and hands it to the engine', () => {
		const { access, folder } = setup()
		const data = folder('data')
		const view = access.add('p', data)
		expect(view.folders).toEqual([{ path: data }])
		expect(access.directoriesFor('p')).toEqual([data])
		expect(access.directoriesFor('other')).toEqual([])
	})
	it('refuses a file, a repeat, the project own folder, a relative path and a full list', () => {
		const { access, folder, root } = setup()
		const data = folder('data')
		writeFileSync(join(root, 'file.txt'), 'x')
		expect(() => access.add('p', join(root, 'file.txt'))).toThrow('not a folder')
		access.add('p', data)
		expect(() => access.add('p', data)).toThrow('already on the list')
		expect(() => access.add('p', folder('own'), join(root, 'own'))).toThrow('own folder')
		expect(() => access.add('p', 'relative/dir')).toThrow()
		for (let i = 0; i < 49; i++) access.add('p', folder(`f${i}`))
		expect(() => access.add('p', folder('one-more'))).toThrow('Up to 50')
	})
	it('refuses a broad folder outright', () => {
		const { access, home } = setup()
		expect(() => access.add('p', home)).toThrow('too broad')
		expect(() => access.add('p', '/')).toThrow('too broad')
	})
	it('removes only an entry that is on the list', () => {
		const { access, folder } = setup()
		const a = folder('a')
		access.add('p', a)
		expect(() => access.remove('p', folder('b'))).toThrow('no longer on the list')
		expect(access.remove('p', a).folders).toEqual([])
	})
	it('shows a folder that disappeared and leaves it out of the engine start', () => {
		const { access, folder, root } = setup()
		const gone = folder('gone')
		access.add('p', gone)
		// A folder removed from the disk stays listed so it can be taken off.
		const reread = new ProjectAccess(join(root, 'access.json'), { isFolder: () => false })
		expect(reread.directoriesFor('p')).toEqual([])
		expect(reread.view('p').folders[0]?.path).toBe(gone)
	})
	it('says a change applies after the engine restarts only once it has started', () => {
		const { access, folder } = setup()
		expect(access.add('p', folder('a')).restartNeeded).toBeUndefined()
		access.engineStarted('p')
		expect(access.view('p').restartNeeded).toBeUndefined()
		expect(access.add('p', folder('b')).restartNeeded).toBe(true)
		access.engineStarted('p')
		expect(access.view('p').restartNeeded).toBeUndefined()
	})
	it('with a shared folder backend, reads and writes only there and keeps the list when it refuses', () => {
		const { root, folder, home } = setup()
		const data = folder('data')
		let shared: string[] = []
		let refuse = false
		const access = new ProjectAccess(join(root, 'shared.json'), {
			env: { platform: 'linux', home, env: {} },
			folders: {
				list: () => [...shared],
				set: (_id, folders) => {
					if (refuse) throw new Error('inside another folder')
					shared = folders
				},
			},
		})
		access.add('p', data)
		expect(shared).toEqual([data])
		refuse = true
		expect(() => access.add('p', folder('more'))).toThrow('inside another folder')
		expect(access.view('p').folders.map((item) => item.path)).toEqual([data])
		refuse = false
		access.remove('p', data)
		expect(shared).toEqual([])
	})
	it('forgets a project that left', () => {
		const { access, folder, file } = setup()
		access.add('p', folder('a'))
		access.setComputer('p', false)
		access.forget('p')
		expect(new ProjectAccess(file).view('p')).toEqual({ computer: true, folders: [] })
	})
	it('reads a damaged file as defaults', () => {
		const { file } = setup()
		writeFileSync(file, '{')
		expect(new ProjectAccess(file).view('p')).toEqual({ computer: true, folders: [] })
	})
})

describe('a project with no folder of its own', () => {
	it('says so in its view, and keeps listing the folders it was given', () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-project-access-'))
		const data = join(root, 'data')
		mkdirSync(data, { recursive: true })
		const access = new ProjectAccess(join(root, 'access.json'), {
			env: { platform: 'linux', home: join(root, 'home'), env: {} },
			folderless: (id) => id === 'p',
		})
		expect(access.view('p')).toEqual({ computer: true, folders: [], folderless: true })
		expect(access.view('other').folderless).toBeUndefined()
		access.add('p', data)
		expect(access.view('p').folders.map((folder) => folder.path)).toEqual([data])
	})
})
