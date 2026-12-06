import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { folderIsHeld, planFolderRename, runUndoable } from './project-folder-rename.js'
import { ProjectOriginStore, isNamzuFolder } from './project-origins.js'
import { tmpRoot } from './test-temp-root.js'

const taken =
	(...paths: string[]) =>
	async (path: string) =>
		paths.includes(path)

describe('planFolderRename', () => {
	const base = { path: '/docs/Namzu/New project', owned: true, exists: taken() }
	it('moves a folder Namzu made to the sanitised name beside it', async () => {
		expect(await planFolderRename({ ...base, name: 'Copenhagen Trip' })).toEqual({
			kind: 'move',
			target: '/docs/Namzu/Copenhagen Trip',
		})
		expect(await planFolderRename({ ...base, name: 'a/b:c' })).toEqual({
			kind: 'move',
			target: '/docs/Namzu/a-b-c',
		})
	})
	it('takes the next free name when the name is taken', async () => {
		const exists = taken('/docs/Namzu/Trip', '/docs/Namzu/Trip 2')
		expect(await planFolderRename({ ...base, exists, name: 'Trip' })).toEqual({
			kind: 'move',
			target: '/docs/Namzu/Trip 3',
		})
	})
	it('never renames a folder the person chose', async () => {
		expect(await planFolderRename({ ...base, owned: false, name: 'Trip' })).toEqual({
			kind: 'keep',
			reason: 'not-namzus',
		})
	})
	it('keeps a folder that already has the name, and renames a case-only change', async () => {
		expect(await planFolderRename({ ...base, name: 'New project' })).toEqual({
			kind: 'keep',
			reason: 'same-name',
		})
		const exists = taken('/docs/Namzu/trip')
		expect(
			await planFolderRename({
				path: '/docs/Namzu/trip',
				owned: true,
				exists,
				name: 'Trip',
				caseInsensitive: true,
			}),
		).toEqual({ kind: 'move', target: '/docs/Namzu/Trip' })
	})
})

describe('folderIsHeld', () => {
	it('is true for the codes that mean something is using the folder', () => {
		for (const code of ['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'])
			expect(folderIsHeld({ code })).toBe(true)
		expect(folderIsHeld({ code: 'ENOENT' })).toBe(false)
		expect(folderIsHeld(new Error('x'))).toBe(false)
	})
})

describe('runUndoable', () => {
	it('undoes the finished steps, newest first, when a later one fails', async () => {
		const log: string[] = []
		const step = (name: string, fail = false) => ({
			name,
			run: () => {
				log.push(`run ${name}`)
				if (fail) throw new Error(`${name} failed`)
			},
			undo: () => {
				log.push(`undo ${name}`)
			},
		})
		const result = await runUndoable([step('a'), step('b'), step('c', true), step('d')])
		expect(result).toMatchObject({ ok: false, failed: 'c', undoFailed: [] })
		expect(log).toEqual(['run a', 'run b', 'run c', 'undo b', 'undo a'])
	})
	it('reports an undo that fails and still tries the rest', async () => {
		const result = await runUndoable([
			{ name: 'a', run: () => undefined, undo: () => undefined },
			{
				name: 'b',
				run: () => undefined,
				undo: () => {
					throw new Error('stuck')
				},
			},
			{
				name: 'c',
				run: () => {
					throw new Error('no')
				},
				undo: () => undefined,
			},
		])
		expect(result).toMatchObject({ ok: false, failed: 'c', undoFailed: ['b'] })
	})
	it('succeeds when every step runs', async () => {
		expect(await runUndoable([{ name: 'a', run: () => undefined, undo: () => undefined }])).toEqual(
			{
				ok: true,
			},
		)
	})
})

describe('project origins', () => {
	it('keeps the folders Namzu made across a new store, and follows a move', () => {
		const file = join(tmpRoot('namzu-origins-'), 'origins.json')
		const first = new ProjectOriginStore(file)
		first.add('/d/Namzu/Trip')
		expect(new ProjectOriginStore(file).has('/d/Namzu/Trip')).toBe(true)
		first.move('/d/Namzu/Trip', '/d/Namzu/Plan')
		const again = new ProjectOriginStore(file)
		expect(again.has('/d/Namzu/Trip')).toBe(false)
		expect(again.has('/d/Namzu/Plan')).toBe(true)
	})
	it('treats a direct child of Documents/Namzu as Namzu’s only when it was recorded or is named like the old default', () => {
		const origins = { has: (path: string) => path === '/d/Namzu/Trip' }
		const owns = (path: string) => isNamzuFolder(path, '/d/Namzu', origins)
		expect(owns('/d/Namzu/Trip')).toBe(true)
		expect(owns('/d/Namzu/New project')).toBe(true)
		expect(owns('/d/Namzu/New project 7')).toBe(true)
		expect(owns('/d/Namzu/Mine')).toBe(false)
		expect(owns('/d/Namzu/Trip/deeper')).toBe(false)
		expect(owns('/elsewhere/New project')).toBe(false)
	})
	it('reads a damaged file as empty', () => {
		expect(new ProjectOriginStore(join(tmpRoot('namzu-origins-bad-'), 'none.json')).has('/x')).toBe(
			false,
		)
	})
})
