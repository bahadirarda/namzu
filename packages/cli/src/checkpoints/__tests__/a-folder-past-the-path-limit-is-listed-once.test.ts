import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { git } from '../../__fixtures__/git-repo.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { FileCheckpointStore } from '../store.js'
import { WorkspaceTooLargeError } from '../workspace.js'

let root: string
let cwd: string
let store: FileCheckpointStore

beforeEach(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), 'namzu-path-limit-')))
	cwd = join(root, 'project')
	await mkdir(cwd)
	store = new FileCheckpointStore(join(root, 'history'), cwd)
	store.beginTurn('Run commands', 'limit-turn')
})

afterEach(() => removeTempDir(root))

it('says a folder is too large, and does not list it again for the rest of the session', async () => {
	git(cwd, 'init', '-q')
	const names = Array.from({ length: 6_100 }, (_, i) => join(cwd, `f${i}.txt`))
	for (let i = 0; i < names.length; i += 200)
		await Promise.all(names.slice(i, i + 200).map((name) => writeFile(name, 'x')))
	await expect(store.snapshotWorkspace('limit-turn')).rejects.toBeInstanceOf(WorkspaceTooLargeError)
	// The folder shrinks below the limit. The session already learned it was too
	// large, so it does not pay for another listing before every command.
	for (let i = 0; i < names.length; i += 200)
		await Promise.all(names.slice(i, i + 200).map((name) => rm(name)))
	await writeFile(join(cwd, 'a.txt'), 'a')
	await expect(store.snapshotWorkspace('limit-turn')).rejects.toBeInstanceOf(WorkspaceTooLargeError)
})

it('still takes a snapshot of a folder under the limit', async () => {
	git(cwd, 'init', '-q')
	await writeFile(join(cwd, 'a.txt'), 'a')
	const snapshot = await store.snapshotWorkspace('limit-turn')
	expect([...(snapshot?.files.keys() ?? [])]).toEqual(['a.txt'])
})
