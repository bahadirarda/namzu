import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LegacyAccessMirror, ProjectAccess } from './project-access.js'
import { type ProjectRecord, ProjectRecords } from './project-records.js'
import { tmpRoot } from './test-temp-root.js'

/** A records file with one folder project (`own`) and one project with no folder (`files`). */
function setup() {
	const root = tmpRoot('namzu-project-access-')
	const folder = (name: string) => {
		const path = join(root, name)
		mkdirSync(path, { recursive: true })
		return path
	}
	const home = folder('home')
	const own = folder('own')
	const records = new ProjectRecords({ file: join(root, 'project-records.json') })
	records.load({ paths: [own], idOf: () => 'p' })
	const loose = records.addFolderless({ id: 'f', name: 'Notes', home })
	const mirrored: ProjectRecord[] = []
	const access = new ProjectAccess({
		records,
		env: { platform: 'linux', home, env: {} },
		caseInsensitive: false,
		mirror: (record) => mirrored.push(record),
	})
	return { root, folder, access, home, own, records, loose, mirrored }
}

describe('what a project may use without asking', () => {
	it('starts with the computer on and the project’s own folder listed', () => {
		const { access, own } = setup()
		const view = access.view('p')
		expect(view).toMatchObject({ computer: true, name: 'own', limit: 16 })
		expect(view.folders).toEqual([{ path: own, state: 'active', own: true, default: true }])
		expect(view.start).toEqual({ kind: 'folder', path: own })
		expect(access.computerAllowed('p')).toBe(true)
	})
	it('turns the computer off and on, per project, and writes the older file in step', () => {
		const { access, mirrored } = setup()
		access.setComputer('p', false)
		expect(access.computerAllowed('p')).toBe(false)
		expect(access.computerAllowed('f')).toBe(true)
		expect(mirrored.at(-1)?.computer).toBe(false)
		access.setComputer('p', true)
		expect(access.view('p').computer).toBe(true)
		expect(() => access.setComputer('p', 'no')).toThrow()
	})
	it('gives a picked folder, lists it and hands it to the engine', () => {
		const { access, folder } = setup()
		const data = folder('data')
		const view = access.add('p', data)
		expect(view.folders.map((item) => [item.path, item.state])).toContainEqual([data, 'active'])
		expect(access.directoriesFor('p')).toEqual([data])
		expect(access.directoriesFor('f')).toEqual([])
	})
	it('gives exactly the folder the consent named, not what the path points at by then', async () => {
		const { access, folder, root } = setup()
		const consented = folder('shared')
		const elsewhere = folder('elsewhere')
		const { renameSync, symlinkSync } = await import('node:fs')
		// The person read the consent for `shared`; before they pressed the button it became a link.
		renameSync(consented, join(root, 'shared-moved'))
		symlinkSync(elsewhere, consented, 'dir')
		expect(() => access.add('p', consented, { exact: true })).toThrow('changed')
		expect(access.directoriesFor('p')).toEqual([])
	})
	it('refuses a file, a repeat, the project own folder, a relative path and a full list', () => {
		const { access, folder, root, own } = setup()
		const data = folder('data')
		writeFileSync(join(root, 'file.txt'), 'x')
		expect(() => access.add('p', join(root, 'file.txt'))).toThrow('not a folder')
		access.add('p', data)
		expect(() => access.add('p', data)).toThrow('already on the list')
		expect(() => access.add('p', own)).toThrow('own folder')
		expect(() => access.add('p', 'relative/dir')).toThrow()
		// The project's own folder counts toward the 16.
		for (let i = 0; i < 14; i++) access.add('p', folder(`f${i}`))
		expect(access.view('p').folders).toHaveLength(16)
		expect(() => access.add('p', folder('one-more'))).toThrow('16 folders at most')
	})
	it('says a folder inside a given one is already covered, and refuses a folder that holds one', () => {
		const { access, folder } = setup()
		const data = folder('data')
		const inner = join(data, 'inner')
		mkdirSync(inner)
		access.add('p', data)
		expect(() => access.add('p', inner)).toThrow('already covers')
		const loose = folder('loose')
		const deep = join(loose, 'deep')
		mkdirSync(deep)
		access.add('p', deep)
		expect(() => access.add('p', loose)).toThrow('holds a folder')
	})
	it('refuses a broad folder outright', () => {
		const { access, home } = setup()
		expect(() => access.add('p', home)).toThrow('too broad')
		expect(() => access.add('p', '/')).toThrow('too broad')
	})
	it('refuses a new folder while the computer is off', () => {
		const { access, folder } = setup()
		access.setComputer('p', false)
		expect(() => access.add('p', folder('data'))).toThrow('Turn on')
	})
	it('removes only an entry that is on the list, and never the project’s own folder', () => {
		const { access, folder, own } = setup()
		const a = folder('a')
		access.add('p', a)
		expect(() => access.remove('p', folder('b'))).toThrow('no longer on the list')
		expect(() => access.remove('p', own)).toThrow('own folder stays')
		expect(access.remove('p', a).folders.map((item) => item.path)).toEqual([own])
		expect(access.directoriesFor('p')).toEqual([])
	})
	it('turning the computer off revokes every folder, and each needs allowing again', () => {
		const { access, folder, own } = setup()
		const a = folder('a')
		const b = folder('b')
		access.add('p', a)
		access.add('p', b)
		const off = access.setComputer('p', false)
		expect(off.folders.map((item) => [item.path, item.state])).toEqual([
			[own, 'active'],
			[a, 'revoked'],
			[b, 'revoked'],
		])
		expect(access.directoriesFor('p')).toEqual([])
		// On again does not bring them back; the person allows each one.
		const on = access.setComputer('p', true)
		expect(on.folders.filter((item) => item.state === 'revoked')).toHaveLength(2)
		expect(access.directoriesFor('p')).toEqual([])
		access.allow('p', a)
		expect(access.directoriesFor('p')).toEqual([a])
		expect(() => access.allow('p', folder('c'))).toThrow('no longer on the list')
	})
	it('cannot allow a folder while the computer is off', () => {
		const { access, folder } = setup()
		const a = folder('a')
		access.add('p', a)
		access.setComputer('p', false)
		expect(() => access.allow('p', a)).toThrow('Turn on')
	})
	it('shows a folder that disappeared and leaves it out of the engine start', () => {
		const { root, folder, records } = setup()
		const gone = folder('gone')
		const access = new ProjectAccess({
			records,
			env: { platform: 'linux', home: join(root, 'home'), env: {} },
			caseInsensitive: false,
		})
		access.add('p', gone)
		const reread = new ProjectAccess({ records, isFolder: () => false, caseInsensitive: false })
		expect(reread.directoriesFor('p')).toEqual([])
		expect(reread.view('p').folders.map((item) => item.path)).toContain(gone)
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
	it('writes every change through the mirror, with the folder state the record holds', () => {
		const { access, folder, mirrored } = setup()
		const a = folder('a')
		access.add('p', a)
		expect(mirrored.at(-1)?.folders.map((item) => item.path)).toContain(a)
		access.remove('p', a)
		expect(mirrored.at(-1)?.folders.map((item) => item.path)).not.toContain(a)
	})
})

describe('the folder new conversations start in', () => {
	it('is the project’s own folder until another is marked Default', () => {
		const { access, folder, own } = setup()
		const a = folder('a')
		access.add('p', a)
		expect(access.view('p').start).toEqual({ kind: 'folder', path: own })
		expect(access.setStart('p', a).start).toEqual({ kind: 'folder', path: a })
		expect(access.view('p').folders.find((item) => item.path === a)?.default).toBe(true)
		expect(access.view('p').folders.find((item) => item.path === own)?.default).toBeUndefined()
		expect(access.setStart('p', 'natural').start).toEqual({ kind: 'folder', path: own })
		// What an earlier version wrote when it asked for each conversation picks no folder.
		access.setStart('p', a)
		expect(access.setStart('p', 'ask').start).toEqual({ kind: 'folder', path: own })
	})
	it('refuses a default that is not on the list or is switched off', () => {
		const { access, folder } = setup()
		const a = folder('a')
		access.add('p', a)
		expect(() => access.setStart('p', folder('b'))).toThrow('on the list')
		access.setComputer('p', false)
		expect(() => access.setStart('p', a)).toThrow('on the list')
	})
	it('falls back when the default folder is removed', () => {
		const { access, folder, own } = setup()
		const a = folder('a')
		access.add('p', a)
		access.setStart('p', a)
		access.remove('p', a)
		expect(access.view('p').start).toEqual({ kind: 'folder', path: own })
	})
})

describe('a project with no folder of its own', () => {
	it('says so in its view and starts in its files until a folder is given', () => {
		const { access, loose } = setup()
		const view = access.view('f')
		expect(view).toMatchObject({ computer: true, folderless: true, name: 'Notes' })
		expect(view.folders).toEqual([])
		expect(view.start).toEqual({ kind: 'files' })
		expect(loose.filesFolder).toBeTruthy()
	})
	it('makes the first folder it is given the one new conversations start in, and picks no other for the person', () => {
		const { access, folder } = setup()
		const a = folder('a')
		const b = folder('b')
		const one = access.add('f', a)
		expect(one.folders.map((item) => [item.path, item.default])).toEqual([[a, true]])
		expect(one.start).toEqual({ kind: 'folder', path: a })
		access.add('f', b)
		expect(access.view('f').start).toEqual({ kind: 'folder', path: a })
		expect(access.setStart('f', 'ask').start).toEqual({ kind: 'files' })
		// Removing the Default leaves a folder nobody marked: work goes to the project's files.
		access.setStart('f', a)
		const left = access.remove('f', a)
		expect(left.start).toEqual({ kind: 'files' })
		expect(left.folders.map((item) => [item.path, item.default])).toEqual([[b, undefined]])
	})
	it('goes back to its files when its only folder is taken away or revoked', () => {
		const { access, folder } = setup()
		const a = folder('a')
		access.add('f', a)
		expect(access.setComputer('f', false).start).toEqual({ kind: 'files' })
		access.setComputer('f', true)
		access.allow('f', a)
		access.setStart('f', a)
		expect(access.remove('f', a).start).toEqual({ kind: 'files' })
	})
})

describe('work started in a folder', () => {
	it('is found by the folder it was set to, folders inside it included', () => {
		const { access, folder, records, own } = setup()
		const a = folder('a')
		access.add('p', a)
		records.setConversationFolder('p', 'c1', a)
		records.setConversationFolder('p', 'c2', join(a, 'inner'))
		records.setConversationFolder('p', 'c3', folder('b'))
		expect(access.conversationsUsing('p', a).sort()).toEqual(['c1', 'c2'])
		// With the computer off, work in any granted folder ends; the project's own folder stays.
		records.setConversationFolder('p', 'c4', own)
		const ending = access.conversationsUsing('p', undefined)
		expect(ending.sort()).toEqual(['c1', 'c2', 'c3'])
	})
	it('forgets a conversation’s folder when it is cleared', () => {
		const { access, folder, records } = setup()
		const a = folder('a')
		access.add('p', a)
		records.setConversationFolder('p', 'c1', a)
		records.setConversationFolder('p', 'c1', undefined)
		expect(access.conversationsUsing('p', a)).toEqual([])
	})
})

describe('the older computer file', () => {
	it('keeps the switch for an older Namzu, per project, across a restart', () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-legacy-access-'))
		const file = join(root, 'project-access.json')
		const mirror = new LegacyAccessMirror(file)
		mirror.setComputer('p', false)
		expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
			version: 1,
			projects: { p: { computer: false } },
		})
		// Another start keeps what was there and what an older Namzu wrote besides.
		writeFileSync(
			file,
			JSON.stringify({ version: 1, projects: { p: { computer: false }, q: { folders: ['/x'] } } }),
		)
		const again = new LegacyAccessMirror(file)
		again.setComputer('p', true)
		expect(JSON.parse(readFileSync(file, 'utf8')).projects).toEqual({ q: { folders: ['/x'] } })
		again.forget('q')
		expect(JSON.parse(readFileSync(file, 'utf8')).projects).toEqual({})
	})
	it('reads a damaged file as defaults', () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-legacy-access-'))
		const file = join(root, 'project-access.json')
		writeFileSync(file, '{')
		const mirror = new LegacyAccessMirror(file)
		mirror.setComputer('p', false)
		expect(existsSync(file)).toBe(true)
		expect(JSON.parse(readFileSync(file, 'utf8')).projects).toEqual({ p: { computer: false } })
	})
})
