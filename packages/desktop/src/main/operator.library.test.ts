import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { LIBRARY_FILES_METHOD } from '../shared/library-protocol.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

/** A file is opened only from the list the Library was given, and only while it is that file. */

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
	vi.restoreAllMocks()
})

async function setup(names: readonly string[]) {
	const project = await realpath(await mkdtemp(join(tmpdir(), 'namzu-library-open-')))
	directories.push(project)
	for (const name of names) await writeFile(join(project, name), 'x')
	const listed: Record<string, unknown>[] = []
	vi.spyOn(RuntimeClient.prototype, 'supportsSavedFolders').mockReturnValue(true)
	vi.spyOn(RuntimeClient.prototype, 'supportsLibraryFiles').mockReturnValue(true)
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method === LIBRARY_FILES_METHOD)
			return Promise.resolve({ folders: [{ folder: project, files: listed }], failed: [] })
		return request.call(this, method, params, timeout)
	})
	const openIn = { editors: vi.fn(), open: vi.fn().mockResolvedValue(undefined) }
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		() => {},
		project,
		undefined,
		undefined,
		openIn,
	)
	owners.push(owner)
	await owner.openProject(project)
	const list = (name: string, over: Record<string, unknown> = {}) =>
		listed.push({
			path: join(project, name),
			sessionId: 'session',
			title: 'Made it',
			at: '2026-09-01T10:00:00.000Z',
			...over,
		})
	return { owner, project, openIn, list }
}

it('opens a listed document in its program and any other file in its folder', async () => {
	const { owner, project, openIn, list } = await setup(['report.pdf', 'run.sh', 'unlisted.pdf'])
	list('report.pdf')
	list('run.sh')
	await owner.libraryFiles()
	expect(await owner.openLibraryFile(join(project, 'report.pdf'))).toEqual({ missing: false })
	expect(openIn.open).toHaveBeenLastCalledWith(join(project, 'report.pdf'), 'file', 'system')
	await owner.openLibraryFile(join(project, 'run.sh'))
	expect(openIn.open).toHaveBeenLastCalledWith(join(project, 'run.sh'), 'file', 'file-manager')
	openIn.open.mockClear()
	await expect(owner.openLibraryFile(join(project, 'unlisted.pdf'))).rejects.toThrow(
		'not in the list',
	)
	expect(openIn.open).not.toHaveBeenCalled()
})

it('opens nothing for a file that is gone or a link that leads elsewhere now', async () => {
	const { owner, project, openIn, list } = await setup(['handed.txt', 'other.txt'])
	list('gone.txt')
	await symlink(join(project, 'other.txt'), join(project, 'link.txt'))
	list('link.txt', { real: join(project, 'handed.txt') })
	await owner.libraryFiles()
	expect(await owner.openLibraryFile(join(project, 'gone.txt'))).toEqual({ missing: true })
	expect(await owner.openLibraryFile(join(project, 'link.txt'))).toEqual({ missing: true })
	expect(openIn.open).not.toHaveBeenCalled()
})
