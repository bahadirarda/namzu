import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'

/**
 * A project's screen is there while its engine still connects. A folder given in that time, after the
 * engine was sent the list and before the project is ready, reaches the engine too.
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

it('tells the engine of a folder given while the project connects', async () => {
	const base = await realpath(await mkdtemp(join(tmpdir(), 'namzu-operator-connecting-')))
	directories.push(base)
	const project = join(base, 'project')
	const given = join(base, 'library')
	for (const folder of [project, given]) await mkdir(folder)
	const log = join(base, 'requests.jsonl')
	const folders: string[] = []
	const applied: Promise<boolean>[] = []
	const owner: Operator = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_PROJECT_TOLD: '1', FIXTURE_REQUEST_LOG: log },
		},
		() => {},
		base,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			extraFolders: () => folders,
			// Read right after the engine answered the list of folders, before the project is ready.
			projectContext: (projectId) => {
				if (applied.length === 0) {
					folders.push(given)
					applied.push(owner.applyProjectFolders(projectId))
				}
				return { brief: 'Work in the library.' }
			},
		},
	)
	owners.push(owner)
	await owner.openProject(project)
	expect(await Promise.all(applied)).toEqual([true])
	const sent = (await readFile(log, 'utf8'))
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as { method: string; params: { folders?: string[] } })
		.filter((request) => request.method === 'namzu/project/folders')
		.map((request) => request.params.folders)
	expect(sent).toEqual([[], [given]])
})
