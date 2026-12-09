import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	checkName,
	copyIntoProject,
	existingEntry,
	listProjectFiles,
	makeProjectFolder,
	projectStorage,
	renameProjectEntry,
	resolveInside,
	trashProjectEntry,
} from './project-files-store.js'

function world() {
	const base = mkdtempSync(join(tmpdir(), 'namzu-project-files-'))
	const root = join(base, 'files')
	const outside = join(base, 'outside')
	const source = join(base, 'source')
	for (const dir of [root, outside, source]) mkdirSync(dir)
	return { base, root, outside, source }
}
const text = (path: string, body = 'x') => writeFileSync(path, body)

describe('names and paths', () => {
	it('refuses names that are not one plain name', () => {
		for (const bad of ['', '  ', '.', '..', 'a/b', 'a\\b', 'a\0b'])
			expect(() => checkName(bad)).toThrow()
		expect(checkName('  notes.txt ')).toBe('notes.txt')
	})
	it('on Windows refuses device names, streams, reserved characters and a trailing dot or space', async () => {
		for (const bad of ['CON', 'nul.txt', 'Com1', 'LPT9.log', 'a:b', 'a?.txt', 'a.'])
			expect(() => checkName(bad, true), bad).toThrow('Windows cannot use')
		expect(checkName('console.txt', true)).toBe('console.txt')
		expect(checkName('CON', false)).toBe('CON')
		const w = world()
		await expect(resolveInside(w.root, 'ok/aux', true)).rejects.toThrow('not in this project')
		await expect(resolveInside(w.root, 'ok/a:stream', true)).rejects.toThrow('not in this project')
	})
	it('refuses a place outside the files folder', async () => {
		const w = world()
		for (const bad of ['..', '../outside', 'a/../../outside', '/etc', 'a//b', 'a\\b'])
			await expect(resolveInside(w.root, bad)).rejects.toThrow('not in this project')
		await expect(resolveInside(w.root, 'notes/a.txt')).resolves.toBe(join(w.root, 'notes', 'a.txt'))
		await expect(resolveInside(w.root, '')).resolves.toBe(w.root)
	})
	it('refuses a path that goes through a link pointing out', async () => {
		const w = world()
		symlinkSync(w.outside, join(w.root, 'door'))
		await expect(resolveInside(w.root, 'door/secret.txt')).rejects.toThrow('not in this project')
		await expect(resolveInside(w.root, 'door')).resolves.toBe(join(w.root, 'door'))
	})
})

describe('a very deep folder', () => {
	it('is refused in words before anything is copied, and a path that deep inside is not found', async () => {
		const w = world()
		let deep = join(w.source, 'deep')
		for (let i = 0; i < 20; i++) deep = join(deep, `d${i}`)
		mkdirSync(deep, { recursive: true })
		text(join(deep, 'leaf.txt'))
		const result = await copyIntoProject({
			root: w.root,
			into: '',
			paths: [join(w.source, 'deep')],
			allowLarge: false,
		})
		expect(result.added).toEqual([])
		expect(result.refused[0]?.reason).toContain('nested more than')
		expect(existsSync(join(w.root, 'deep'))).toBe(false)
	})
})

describe('listing', () => {
	it('lists files and folders, hides the instructions file, hidden names and links', async () => {
		const w = world()
		text(join(w.root, 'AGENTS.md'))
		text(join(w.root, '.hidden'))
		text(join(w.root, 'b.txt'), 'bbb')
		text(join(w.root, 'A.txt'))
		mkdirSync(join(w.root, 'notes'))
		text(join(w.root, 'notes', 'AGENTS.md'))
		symlinkSync(w.outside, join(w.root, 'door'))
		const view = await listProjectFiles(w.root)
		expect(view.truncated).toBe(false)
		expect(view.entries.map((e) => `${e.kind}:${e.path}`)).toEqual([
			'file:A.txt',
			'file:b.txt',
			'folder:notes',
			'file:notes/AGENTS.md',
		])
		expect(view.entries.find((e) => e.name === 'b.txt')?.size).toBe(3)
	})
})

describe('copying in', () => {
	it('copies files and a whole folder, and counts the files', async () => {
		const w = world()
		text(join(w.source, 'one.txt'), '1')
		mkdirSync(join(w.source, 'dir', 'deep'), { recursive: true })
		text(join(w.source, 'dir', 'two.txt'), '2')
		text(join(w.source, 'dir', 'deep', 'three.txt'), '3')
		const result = await copyIntoProject({
			root: w.root,
			into: '',
			paths: [join(w.source, 'one.txt'), join(w.source, 'dir')],
			allowLarge: false,
		})
		expect(result).toEqual({ added: ['one.txt', 'dir'], copied: 3, refused: [] })
		expect(readFileSync(join(w.root, 'dir', 'deep', 'three.txt'), 'utf8')).toBe('3')
	})
	it('says plainly that a name exists and never overwrites it', async () => {
		const w = world()
		text(join(w.root, 'one.txt'), 'kept')
		text(join(w.source, 'one.txt'), 'new')
		const result = await copyIntoProject({
			root: w.root,
			into: '',
			paths: [join(w.source, 'one.txt')],
			allowLarge: false,
		})
		expect(result.added).toEqual([])
		expect(result.refused).toEqual([{ name: 'one.txt', reason: '“one.txt” already exists here.' }])
		expect(readFileSync(join(w.root, 'one.txt'), 'utf8')).toBe('kept')
	})
	it('refuses a folder that already exists whole, and two items with one name', async () => {
		const w = world()
		mkdirSync(join(w.root, 'dir'))
		mkdirSync(join(w.source, 'dir'))
		mkdirSync(join(w.base, 'other'))
		text(join(w.source, 'a.txt'))
		text(join(w.base, 'other', 'a.txt'))
		const result = await copyIntoProject({
			root: w.root,
			into: '',
			paths: [join(w.source, 'dir'), join(w.source, 'a.txt'), join(w.base, 'other', 'a.txt')],
			allowLarge: false,
		})
		expect(result.added).toEqual(['a.txt'])
		expect(result.refused.map((r) => r.reason)).toEqual([
			'“dir” already exists here.',
			'“a.txt” already exists here.',
		])
	})
	it('leaves links out: a link given directly is refused, a link inside a folder is not copied', async () => {
		const w = world()
		text(join(w.outside, 'secret.txt'), 'secret')
		symlinkSync(join(w.outside, 'secret.txt'), join(w.source, 'link.txt'))
		mkdirSync(join(w.source, 'dir'))
		text(join(w.source, 'dir', 'plain.txt'))
		symlinkSync(w.outside, join(w.source, 'dir', 'door'))
		const result = await copyIntoProject({
			root: w.root,
			into: '',
			paths: [join(w.source, 'link.txt'), join(w.source, 'dir')],
			allowLarge: false,
		})
		expect(result.added).toEqual(['dir'])
		expect(result.refused[0]?.reason).toContain('is a link')
		expect(existsSync(join(w.root, 'dir', 'plain.txt'))).toBe(true)
		expect(existsSync(join(w.root, 'dir', 'door'))).toBe(false)
		expect(existsSync(join(w.root, 'link.txt'))).toBe(false)
	})
	it('refuses a destination outside the files folder and a folder that holds the files folder', async () => {
		const w = world()
		text(join(w.source, 'a.txt'))
		await expect(
			copyIntoProject({
				root: w.root,
				into: '../outside',
				paths: [join(w.source, 'a.txt')],
				allowLarge: false,
			}),
		).rejects.toThrow('not in this project')
		expect(existsSync(join(w.outside, 'a.txt'))).toBe(false)
		const result = await copyIntoProject({
			root: w.root,
			into: '',
			paths: [w.base],
			allowLarge: false,
		})
		expect(result.refused[0]?.reason).toBe('That folder holds the project’s own files.')
	})
	it('copies into a folder of the project, made when it is missing', async () => {
		const w = world()
		text(join(w.source, 'a.txt'))
		await copyIntoProject({
			root: w.root,
			into: 'notes',
			paths: [join(w.source, 'a.txt')],
			allowLarge: false,
		})
		expect(existsSync(join(w.root, 'notes', 'a.txt'))).toBe(true)
	})
	it('asks before copying a large file and copies nothing until told', async () => {
		const w = world()
		text(join(w.source, 'big.bin'), 'x'.repeat(50))
		text(join(w.source, 'small.txt'), 'x')
		const paths = [join(w.source, 'big.bin'), join(w.source, 'small.txt')]
		const asked = await copyIntoProject(
			{ root: w.root, into: '', paths, allowLarge: false, largeBytes: 10 },
			() => 'token-1',
		)
		expect(asked.confirm).toEqual({ token: 'token-1', large: [{ name: 'big.bin', bytes: 50 }] })
		expect(asked.added).toEqual([])
		expect(existsSync(join(w.root, 'small.txt'))).toBe(false)
		const done = await copyIntoProject({
			root: w.root,
			into: '',
			paths,
			allowLarge: true,
			largeBytes: 10,
		})
		expect(done.added).toEqual(['big.bin', 'small.txt'])
	})
	it('a large file inside a folder asks too, by its path', async () => {
		const w = world()
		mkdirSync(join(w.source, 'dir'))
		text(join(w.source, 'dir', 'big.bin'), 'x'.repeat(50))
		const asked = await copyIntoProject(
			{ root: w.root, into: '', paths: [join(w.source, 'dir')], allowLarge: false, largeBytes: 10 },
			() => 't',
		)
		expect(asked.confirm?.large).toEqual([{ name: join('dir', 'big.bin'), bytes: 50 }])
	})
	it('writes files that came as bytes, refusing a bad or taken name', async () => {
		const w = world()
		text(join(w.root, 'taken.txt'))
		const result = await copyIntoProject({
			root: w.root,
			into: '',
			paths: [],
			blobs: [
				{ name: 'dropped.txt', data: new TextEncoder().encode('hello') },
				{ name: 'taken.txt', data: new Uint8Array() },
				{ name: '../escape.txt', data: new Uint8Array() },
			],
			allowLarge: false,
		})
		expect(result.added).toEqual(['dropped.txt'])
		expect(result.refused.map((r) => r.reason)).toEqual([
			'“taken.txt” already exists here.',
			'That name cannot be used.',
		])
		expect(readFileSync(join(w.root, 'dropped.txt'), 'utf8')).toBe('hello')
		expect(existsSync(join(w.base, 'escape.txt'))).toBe(false)
	})
})

describe('folders, renaming and deleting', () => {
	it('makes a folder, refuses an existing name and a name that escapes', async () => {
		const w = world()
		expect(await makeProjectFolder(w.root, '', 'notes')).toBe('notes')
		expect(await makeProjectFolder(w.root, 'notes', 'drafts')).toBe('notes/drafts')
		await expect(makeProjectFolder(w.root, '', 'notes')).rejects.toThrow(
			'“notes” already exists here.',
		)
		await expect(makeProjectFolder(w.root, '', '../x')).rejects.toThrow()
		await expect(makeProjectFolder(w.root, '../outside', 'x')).rejects.toThrow(
			'not in this project',
		)
	})
	it('renames in place, refusing a taken name, a path and the hidden entries', async () => {
		const w = world()
		mkdirSync(join(w.root, 'notes'))
		text(join(w.root, 'notes', 'a.txt'))
		text(join(w.root, 'notes', 'b.txt'))
		text(join(w.root, 'AGENTS.md'))
		expect(await renameProjectEntry(w.root, 'notes/a.txt', 'c.txt')).toBe('notes/c.txt')
		expect(existsSync(join(w.root, 'notes', 'c.txt'))).toBe(true)
		await expect(renameProjectEntry(w.root, 'notes/c.txt', 'b.txt')).rejects.toThrow(
			'“b.txt” already exists here.',
		)
		await expect(renameProjectEntry(w.root, 'notes/c.txt', '../c.txt')).rejects.toThrow()
		await expect(renameProjectEntry(w.root, 'AGENTS.md', 'x.md')).rejects.toThrow(
			'not a file of the project',
		)
		await expect(renameProjectEntry(w.root, 'missing.txt', 'x.md')).rejects.toThrow(
			'no longer there',
		)
	})
	it('moves to the trash only entries it lists, and never through a link', async () => {
		const w = world()
		text(join(w.root, 'a.txt'))
		text(join(w.outside, 'keep.txt'))
		symlinkSync(w.outside, join(w.root, 'door'))
		const trashed: string[] = []
		const trash = async (path: string) => {
			trashed.push(path)
		}
		await trashProjectEntry(w.root, 'a.txt', trash)
		await expect(trashProjectEntry(w.root, 'door', trash)).rejects.toThrow('is a link')
		await expect(trashProjectEntry(w.root, 'door/keep.txt', trash)).rejects.toThrow(
			'not in this project',
		)
		await expect(trashProjectEntry(w.root, '', trash)).rejects.toThrow()
		expect(trashed).toEqual([join(w.root, 'a.txt')])
		await expect(existingEntry(w.root, 'a.txt')).resolves.toBe(join(w.root, 'a.txt'))
	})
})

describe('storage', () => {
	it('adds the bytes of every file, links not followed, with the free space from the volume', async () => {
		const w = world()
		text(join(w.root, 'a.txt'), '12345')
		mkdirSync(join(w.root, 'dir'))
		text(join(w.root, 'dir', 'b.txt'), '123')
		text(join(w.outside, 'big.txt'), 'x'.repeat(1000))
		symlinkSync(w.outside, join(w.root, 'door'))
		const seen: string[] = []
		const view = await projectStorage(w.root, {
			statfs: async (path) => {
				seen.push(path)
				return { bavail: 1000, bsize: 4096 }
			},
		})
		expect(view).toEqual({ usedBytes: 8, capped: false, freeBytes: 4_096_000 })
		expect(seen).toEqual([w.root])
	})
	it('says the number is a floor when the walk ran out of time, and leaves free space out when the system cannot say', async () => {
		const w = world()
		for (let i = 0; i < 4; i++) {
			mkdirSync(join(w.root, `d${i}`))
			text(join(w.root, `d${i}`, 'f.txt'), '12')
		}
		let tick = 0
		const view = await projectStorage(w.root, {
			now: () => tick++ * 1000,
			budgetMs: 2500,
			statfs: async () => {
				throw new Error('no statfs')
			},
		})
		expect(view.capped).toBe(true)
		expect(view.freeBytes).toBeUndefined()
		expect(view.usedBytes).toBeLessThan(8)
	})
})
