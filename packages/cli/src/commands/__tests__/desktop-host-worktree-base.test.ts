import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { projectBranches, worktreeBase } from '../desktop-host-branch.js'

/** A new conversation's Worktree switch costs one git; the list of branches is another question. */

let root: string
let trace: string
const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

function repository(name: string): string {
	const path = join(root, name)
	mkdirSync(path)
	git(path, 'init', '-q', '-b', 'main')
	git(path, 'config', 'user.name', 'M')
	git(path, 'config', 'user.email', 'm@example.invalid')
	return path
}

/** The git processes started while `run` ran, as git itself records them. */
async function started(run: () => Promise<unknown>): Promise<number> {
	rmSync(trace, { force: true })
	vi.stubEnv('GIT_TRACE2_EVENT', trace)
	try {
		await run()
	} finally {
		vi.unstubAllEnvs()
	}
	return readFileSync(trace, 'utf8')
		.split('\n')
		.filter((line) => line.includes('"event":"start"')).length
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-worktree-base-'))
	trace = join(root, 'trace.jsonl')
})
afterEach(() => removeTempDir(root))

describe('whether a worktree can be made from a folder', () => {
	it('names the commit, the same one the list of branches names, with one git', async () => {
		const repo = repository('repo')
		writeFileSync(join(repo, 'a.txt'), 'a')
		git(repo, 'add', 'a.txt')
		git(repo, 'commit', '-q', '-m', 'first')
		const commit = git(repo, 'rev-parse', 'HEAD')

		let base: unknown
		const count = await started(async () => {
			base = await worktreeBase(repo)
		})
		expect(count).toBe(1)
		expect(base).toEqual({ commit })
		expect((await projectBranches(repo))?.commit).toBe(commit)
		expect(await started(() => projectBranches(repo))).toBeGreaterThan(1)
	})

	it('is null without a commit, outside a work tree and inside the git folder', async () => {
		const unborn = repository('unborn')
		const plain = join(root, 'plain')
		mkdirSync(plain)
		for (const folder of [unborn, plain, join(unborn, '.git'), join(root, 'gone')])
			expect(await worktreeBase(folder), folder).toBeNull()
	})
})
