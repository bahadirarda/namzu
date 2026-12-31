import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'

/**
 * A new conversation only asks whether it can be given a worktree. The list of branches, which
 * makes git walk the whole work tree, is asked of an engine that cannot answer that alone.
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

async function setup(engine: 'base' | 'older') {
	const base = await realpath(await mkdtemp(join(tmpdir(), 'namzu-operator-worktree-base-')))
	directories.push(base)
	const project = join(base, 'project')
	await mkdir(project)
	const log = join(base, 'requests.jsonl')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_BRANCHES: engine, FIXTURE_REQUEST_LOG: log },
		},
		() => {},
		base,
	)
	owners.push(owner)
	const view = await owner.openProject(project)
	const asked = async () =>
		(await readFile(log, 'utf8'))
			.split('\n')
			.filter(Boolean)
			.map((line) => (JSON.parse(line) as { method: string }).method)
			.filter((method) => method === 'namzu/project/branches' || method.endsWith('/worktree-base'))
	return { owner, view, asked }
}

it('asks one question about worktrees and lists no branch', async () => {
	const { owner, view, asked } = await setup('base')
	expect(await owner.projectWorktreeBase(view.id)).toEqual({
		commit: 'abc123',
		startsFrom: 'origin/main',
	})
	expect(await asked()).toEqual(['namzu/project/worktree-base'])
})

it('still answers through the list of branches on an engine without the question', async () => {
	const { owner, view, asked } = await setup('older')
	expect((await owner.projectWorktreeBase(view.id))?.commit).toBe('abc123')
	expect(await asked()).toEqual(['namzu/project/branches'])
})
