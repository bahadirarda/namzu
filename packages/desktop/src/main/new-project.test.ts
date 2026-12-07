import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
	createNewProject,
	discardNewProject,
	initNewProjectGit,
	sanitiseFolderName,
} from './new-project.js'

let documents: string
beforeEach(async () => {
	documents = await mkdtemp(join(tmpdir(), 'namzu-docs-'))
})
afterEach(async () => {
	await rm(documents, { recursive: true, force: true })
})

describe('createNewProject', () => {
	it('creates Documents/Namzu/New project and runs git init there', async () => {
		const ran: string[] = []
		const path = await createNewProject({ documents, git: async (cwd) => void ran.push(cwd) })
		expect(path).toBe(join(documents, 'Namzu', 'New project'))
		expect(await readdir(join(documents, 'Namzu'))).toEqual(['New project'])
		expect(ran).toEqual([path])
	})
	it('takes the next free suffix when the name is taken', async () => {
		await mkdir(join(documents, 'Namzu', 'New project'), { recursive: true })
		await writeFile(join(documents, 'Namzu', 'New project', 'notes.txt'), 'mine')
		await mkdir(join(documents, 'Namzu', 'New project 2'))
		await writeFile(join(documents, 'Namzu', 'New project 2', 'notes.txt'), 'mine')
		const path = await createNewProject({ documents, git: async () => undefined })
		expect(path).toBe(join(documents, 'Namzu', 'New project 3'))
	})
	it('fills a gap in the numbering', async () => {
		await mkdir(join(documents, 'Namzu', 'New project'), { recursive: true })
		await writeFile(join(documents, 'Namzu', 'New project', 'notes.txt'), 'mine')
		await mkdir(join(documents, 'Namzu', 'New project 3'))
		await writeFile(join(documents, 'Namzu', 'New project 3', 'notes.txt'), 'mine')
		expect(await createNewProject({ documents, git: async () => undefined })).toBe(
			join(documents, 'Namzu', 'New project 2'),
		)
	})
	it('still creates the folder when git is missing or fails', async () => {
		const missing = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
		const path = await createNewProject({
			documents,
			git: async () => {
				throw missing
			},
		})
		expect(await readdir(path)).toEqual([])
	})
	it('reports a folder it cannot create', async () => {
		await expect(
			createNewProject({
				documents,
				mkdir: async (_path, options) => {
					if (!options.recursive) throw Object.assign(new Error('denied'), { code: 'EACCES' })
				},
			}),
		).rejects.toThrow('denied')
	})
	it('gives up with a message once every suffix is taken', async () => {
		await expect(
			createNewProject({
				documents,
				mkdir: async (_path, options) => {
					if (!options.recursive) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
				},
			}),
		).rejects.toThrow(/is taken/)
	})
})

describe('leftover folders', () => {
	const parent = () => join(documents, 'Namzu')
	it('adopts an empty New project 2 left by an earlier failed create', async () => {
		await mkdir(join(parent(), 'New project'), { recursive: true })
		await writeFile(join(parent(), 'New project', 'notes.txt'), 'mine')
		await mkdir(join(parent(), 'New project 2'))
		expect(await createNewProject({ documents, git: async () => undefined })).toBe(
			join(parent(), 'New project 2'),
		)
	})
	it('adopts a folder holding only an uncommitted .git', async () => {
		await mkdir(join(parent(), 'New project', '.git', 'refs', 'heads'), { recursive: true })
		expect(await createNewProject({ documents, git: async () => undefined })).toBe(
			join(parent(), 'New project'),
		)
	})
	it('skips a folder whose .git already has a commit', async () => {
		await mkdir(join(parent(), 'New project', '.git', 'refs', 'heads'), { recursive: true })
		await writeFile(join(parent(), 'New project', '.git', 'refs', 'heads', 'main'), 'abc\n')
		expect(await createNewProject({ documents, git: async () => undefined })).toBe(
			join(parent(), 'New project 2'),
		)
	})
	it('gives two concurrent creates distinct folders', async () => {
		const [a, b] = await Promise.all([
			createNewProject({ documents, git: async () => undefined }),
			createNewProject({ documents, git: async () => undefined }),
		])
		expect(a).not.toBe(b)
	})
	it('a create whose project fails to open is removed, and the next one reuses the name', async () => {
		const first = await createNewProject({ documents, git: async () => undefined })
		expect(await discardNewProject(first)).toBe(true)
		expect(await readdir(parent())).toEqual([])
		expect(await createNewProject({ documents, git: async () => undefined })).toBe(first)
	})
	it('never removes a folder holding a file other than .git', async () => {
		const path = await createNewProject({ documents, git: async () => undefined })
		await writeFile(join(path, 'draft.md'), 'work')
		expect(await discardNewProject(path)).toBe(false)
		expect(await readdir(path)).toEqual(['draft.md'])
	})
})

describe('sanitiseFolderName', () => {
	it.each([
		['Copenhagen Trip', 'Copenhagen Trip'],
		['  spaced   out  ', 'spaced out'],
		['a/b\\c:d*e?f"g<h>i|j', 'a-b-c-d-e-f-g-h-i-j'],
		['trailing dots...', 'trailing dots'],
		['trailing space .', 'trailing space'],
		['Işık’ın Çalışması', 'Işık’ın Çalışması'],
		['CON', 'CON project'],
		['nul.txt', 'nul.txt project'],
		['COM1', 'COM1 project'],
		['console', 'console'],
		['', 'New project'],
		['...', 'New project'],
		['tab\there', 'tab here'],
		['bell\u0007ring', 'bell-ring'],
	])('turns %j into %j', (name, folder) => {
		expect(sanitiseFolderName(name)).toBe(folder)
	})
	it('caps the name at 60 characters without cutting a character in two', () => {
		expect(sanitiseFolderName('x'.repeat(61))).toBe('x'.repeat(60))
		expect(Array.from(sanitiseFolderName('😀'.repeat(70)))).toHaveLength(60)
	})
})

describe('createNewProject with a name', () => {
	it('names the folder after the project, made safe', async () => {
		const path = await createNewProject({
			documents,
			name: 'Trip: Copenhagen/Malmö',
			git: async () => undefined,
		})
		expect(path).toBe(join(documents, 'Namzu', 'Trip- Copenhagen-Malmö'))
	})
	it('numbers a taken name from 2 and never reuses a folder holding files', async () => {
		const first = await createNewProject({ documents, name: 'Garden', git: async () => undefined })
		await writeFile(join(first, 'plan.txt'), 'mine')
		const second = await createNewProject({ documents, name: 'Garden', git: async () => undefined })
		expect(second).toBe(join(documents, 'Namzu', 'Garden 2'))
		await writeFile(join(second, 'plan.txt'), 'mine')
		expect(await createNewProject({ documents, name: 'Garden', git: async () => undefined })).toBe(
			join(documents, 'Namzu', 'Garden 3'),
		)
	})
})

describe('git setup behind the folder', () => {
	it('returns the folder before git has answered when git is deferred', async () => {
		let finish: () => void = () => undefined
		const slow = new Promise<void>((resolve) => {
			finish = resolve
		})
		const ran: string[] = []
		const path = await createNewProject({
			documents,
			deferGit: true,
			git: async (cwd) => {
				ran.push(cwd)
				await slow
			},
		})
		expect(ran).toEqual([])
		const git = initNewProjectGit(path, async (cwd) => {
			ran.push(cwd)
			await slow
		})
		expect(ran).toEqual([path])
		finish()
		expect(await git).toBe(true)
	})
	it('says git failed instead of rejecting', async () => {
		expect(
			await initNewProjectGit('/x', async () => {
				throw new Error('spawn git ENOENT')
			}),
		).toBe(false)
	})
})

describe('createNewProject in a chosen parent folder', () => {
	it('makes the project there, not in Documents', async () => {
		const parent = join(await mkdtemp(join(tmpdir(), 'namzu-parent-')), 'projects')
		const path = await createNewProject({
			documents,
			parent,
			name: 'Budget',
			git: async () => undefined,
		})
		expect(path).toBe(join(parent, 'Budget'))
		expect(await readdir(documents)).toEqual([])
		await rm(join(parent, '..'), { recursive: true, force: true })
	})
})
