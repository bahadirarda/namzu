import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { Operator } from './operator.js'

/**
 * A folder added to a project shows in its Files pane, "@" and Changes under its whole path.
 * Nothing outside the folders the person added is listed, read, saved or compared.
 */

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

async function setup({ untrusted = false } = {}) {
	const base = await realpath(await mkdtemp(join(tmpdir(), 'namzu-operator-added-')))
	directories.push(base)
	const project = join(base, 'project')
	const added = join(base, 'library')
	const stranger = join(base, 'stranger')
	for (const folder of [project, added, stranger]) await mkdir(folder)
	await writeFile(join(project, 'own.ts'), 'export {}\n')
	await writeFile(join(added, 'lib.ts'), 'export const lib = 1\n')
	await writeFile(join(stranger, 'secret.txt'), 'secret')
	await symlink(join(stranger, 'secret.txt'), join(added, 'leak.txt'))
	const marker = join(base, 'untrusted')
	if (untrusted) await writeFile(marker, '')
	const log = join(base, 'requests.jsonl')
	const openIn = {
		editors: vi.fn().mockResolvedValue([]),
		open: vi.fn().mockResolvedValue(undefined),
	}
	const folders = [added]
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_UNTRUSTED_FILE: marker,
				FIXTURE_REQUEST_LOG: log,
				// The second row is what a host must not be believed about.
				FIXTURE_REPOSITORIES: JSON.stringify([
					{ name: 'project', branch: 'main' },
					{ folder: stranger, name: 'stranger', branch: 'main' },
					{ folder: added, name: 'library', branch: 'topic' },
				]),
			},
		},
		() => {},
		base,
		undefined,
		undefined,
		openIn,
		undefined,
		{ extraFolders: () => folders },
	)
	owners.push(owner)
	const view = await owner.openProject(project)
	const asked = async (method: string) =>
		(await readFile(log, 'utf8'))
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { method: string; params: { folder?: string } })
			.filter((request) => request.method === method)
			.map((request) => request.params.folder)
	return { owner, view, base, project, added, stranger, openIn, folders, asked }
}

it('leads the tree with the added folder, and lists, finds, reads and writes its files', async () => {
	const { owner, view, added } = await setup()
	expect(await owner.listProjectDirectory(view.id, '')).toMatchObject([
		{ path: added, kind: 'directory', added: true },
		{ path: 'own.ts' },
	])
	// A link that leads out of the folder is not listed.
	expect((await owner.listProjectDirectory(view.id, added)).map((entry) => entry.path)).toEqual([
		join(added, 'lib.ts'),
	])
	const index = await owner.projectFileIndex(view.id)
	expect(index.paths).toEqual(['own.ts'])
	expect(index.added).toMatchObject([{ path: added, label: 'library', paths: ['lib.ts'] }])
	const read = await owner.readProjectFile(view.id, join(added, 'lib.ts'))
	expect(read).toMatchObject({ kind: 'text', path: join(added, 'lib.ts') })
	await owner.writeProjectFile(
		view.id,
		join(added, 'lib.ts'),
		'export const lib = 2\n',
		(read as { revision: string }).revision,
	)
	expect(await readFile(join(added, 'lib.ts'), 'utf8')).toBe('export const lib = 2\n')
})

it('resolves a link into the added folder, opens it, and saves a copy of it', async () => {
	const { owner, view, base, added, openIn } = await setup()
	expect(await owner.resolveProjectLinks(view.id, [`${join(added, 'lib.ts')}:1`])).toEqual([
		{ ref: `${join(added, 'lib.ts')}:1`, path: join(added, 'lib.ts'), line: 1 },
	])
	await owner.openProjectPath(view.id, join(added, 'lib.ts'), 'editor', 1)
	expect(openIn.open).toHaveBeenCalledWith(join(added, 'lib.ts'), 'file', 'editor', 1)
	const conversation = await owner.newConversation(view.id)
	const copy = join(base, 'copy.ts')
	expect(
		await owner.saveSessionOutput(conversation.id, join(added, 'lib.ts'), async () => copy),
	).toEqual({ saved: true })
	expect(await readFile(copy, 'utf8')).toBe('export const lib = 1\n')
})

it('reaches nothing outside the folders the person added', async () => {
	const { owner, view, base, added, stranger } = await setup()
	const conversation = await owner.newConversation(view.id)
	const choose = vi.fn(async () => join(base, 'copy.txt'))
	for (const path of [
		join(added, 'leak.txt'),
		`${added}/../stranger/secret.txt`,
		join(stranger, 'secret.txt'),
	]) {
		await expect(owner.readProjectFile(view.id, path)).rejects.toThrow()
		await expect(owner.openProjectPath(view.id, path, 'editor')).rejects.toThrow()
		await expect(owner.saveSessionOutput(conversation.id, path, choose)).rejects.toThrow()
	}
	expect(choose).not.toHaveBeenCalled()
})

it('forgets a folder that was taken away', async () => {
	const { owner, view, added, folders } = await setup()
	folders.length = 0
	expect(await owner.projectAddedFolders(view.id)).toEqual([])
	await expect(owner.readProjectFile(view.id, join(added, 'lib.ts'))).rejects.toThrow()
})

it('offers no added folder in a project that is not trusted', async () => {
	const { owner, view } = await setup({ untrusted: true })
	expect(await owner.projectAddedFolders(view.id)).toEqual([])
	expect(await owner.projectRepositories(view.id)).toEqual([])
})

it('offers as repositories only the folders that were added, and compares only those', async () => {
	const { owner, view, added, stranger, asked } = await setup()
	expect(await owner.projectRepositories(view.id)).toEqual([
		{ name: 'project', branch: 'main' },
		{ folder: added, name: 'library', branch: 'topic' },
	])
	await owner.projectChanges(view.id, added)
	await expect(owner.projectChanges(view.id, stranger)).rejects.toThrow(
		'not one of the folders of this project',
	)
	await expect(owner.projectChanges(view.id, `${added}/sub`)).rejects.toThrow(
		'not one of the folders of this project',
	)
	await expect(owner.projectDiff(view.id, 'secret.txt', stranger)).rejects.toThrow(
		'not one of the folders of this project',
	)
	expect(await asked('namzu/project/changes')).toEqual([added])
})
