import { execFileSync } from 'node:child_process'
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { openManagedWorktrees } from './managed.js'

/**
 * What a new worktree is given beyond what Git checks out, and which of it a
 * removal may clear: only a copy that still reads as copied, from a source that
 * still holds the same.
 */

const dirs: string[] = []
afterEach(() => {
	for (const root of dirs.splice(0)) removeTempDir(root)
})

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
const commitAll = (cwd: string, message: string) => {
	git(cwd, 'add', '-A')
	git(cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', message)
}

function fixture() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-copied-'))
	dirs.push(root)
	const repo = join(root, 'repo')
	const stateRoot = join(root, 'state')
	const outside = join(root, 'outside')
	for (const dir of [repo, stateRoot, outside]) mkdirSync(dir)
	git(repo, 'init', '-q')
	writeFileSync(join(repo, '.gitignore'), '*.local\nconfig/\n')
	writeFileSync(join(repo, 'edited.txt'), 'committed\n')
	writeFileSync(join(repo, 'gone.txt'), 'committed\n')
	commitAll(repo, 'initial')
	const make = async () => {
		const manager = await openManagedWorktrees(repo, { stateRoot })
		const made = await manager.create('task')
		const checkout = {
			path: made.path,
			branch: made.branch,
			baseCommit: git(repo, 'rev-parse', 'HEAD'),
		}
		return { manager, made, path: made.path, remove: () => manager.removeIfSafe(checkout) }
	}
	return { repo, stateRoot, outside, make }
}

/** A repository with a named local file, an unnamed one and uncommitted work. */
function dirty() {
	const found = fixture()
	const { repo } = found
	writeFileSync(join(repo, '.worktreeinclude'), 'app.local\nconfig/\n')
	writeFileSync(join(repo, 'app.local'), 'mine\n')
	writeFileSync(join(repo, 'other.local'), 'not named\n')
	mkdirSync(join(repo, 'config'))
	writeFileSync(join(repo, 'config', 'dev.json'), '{}\n')
	writeFileSync(join(repo, 'AGENTS.md'), 'instructions\n')
	writeFileSync(join(repo, 'edited.txt'), 'edited\n')
	rmSync(join(repo, 'gone.txt'))
	writeFileSync(join(repo, 'new.txt'), 'untracked\n')
	symlinkSync('new.txt', join(repo, 'link'))
	return found
}

/** Every file of the source, to show nothing was written into it. */
const listing = (dir: string) =>
	readdirSync(dir)
		.filter((name) => name !== '.git')
		.sort()

describe('what a new worktree is given', () => {
	it('gets the named local files and the uncommitted work, links as links', async () => {
		const { repo, make } = dirty()
		const before = listing(repo)
		const { path } = await make()
		expect(readFileSync(join(path, 'app.local'), 'utf8')).toBe('mine\n')
		expect(readFileSync(join(path, 'config', 'dev.json'), 'utf8')).toBe('{}\n')
		expect(readFileSync(join(path, 'AGENTS.md'), 'utf8')).toBe('instructions\n')
		expect(readFileSync(join(path, 'edited.txt'), 'utf8')).toBe('edited\n')
		expect(readFileSync(join(path, 'new.txt'), 'utf8')).toBe('untracked\n')
		expect(existsSync(join(path, 'gone.txt'))).toBe(false)
		expect(existsSync(join(path, 'other.local'))).toBe(false)
		expect(lstatSync(join(path, 'link')).isSymbolicLink()).toBe(true)
		expect(readlinkSync(join(path, 'link'))).toBe('new.txt')
		expect(listing(repo)).toEqual(before)
	})

	it('writes nothing through a link the branch holds that leads out of the worktree', async () => {
		const { repo, outside, stateRoot } = fixture()
		git(repo, 'switch', '-q', '-c', 'linked')
		symlinkSync(outside, join(repo, 'config'))
		git(repo, 'add', '-f', 'config')
		commitAll(repo, 'a link')
		git(repo, 'switch', '-q', '-')
		mkdirSync(join(repo, 'config'))
		writeFileSync(join(repo, 'config', 'dev.json'), 'would escape\n')
		writeFileSync(join(repo, '.worktreeinclude'), 'config/\n')
		const manager = await openManagedWorktrees(repo, { stateRoot })
		const made = await manager.create('task', { baseBranch: 'linked' })
		expect(lstatSync(join(made.path, 'config')).isSymbolicLink()).toBe(true)
		expect(readdirSync(outside)).toEqual([])
	})
})

describe('how the project’s servers are started', () => {
	const LAUNCH = '{ "configurations": [] }\n'

	it('goes to a new worktree when Git ignores it', async () => {
		const { repo, make } = fixture()
		writeFileSync(join(repo, '.gitignore'), '.namzu/\n')
		commitAll(repo, 'ignore')
		mkdirSync(join(repo, '.namzu'))
		writeFileSync(join(repo, '.namzu', 'launch.json'), LAUNCH)
		writeFileSync(join(repo, '.namzu', 'other.json'), '{}\n')

		const { path, remove } = await make()

		expect(readFileSync(join(path, '.namzu', 'launch.json'), 'utf8')).toBe(LAUNCH)
		expect(existsSync(join(path, '.namzu', 'other.json'))).toBe(false)
		await expect(remove()).resolves.toBeUndefined()
	})

	it('keeps the other local files coming where Git cannot say, as through a linked folder', async () => {
		const { repo, outside, make } = fixture()
		writeFileSync(join(repo, '.worktreeinclude'), 'app.local\n')
		writeFileSync(join(repo, 'app.local'), 'mine\n')
		writeFileSync(join(outside, 'launch.json'), LAUNCH)
		symlinkSync(outside, join(repo, '.namzu'))

		const { path } = await make()

		expect(readFileSync(join(path, 'app.local'), 'utf8')).toBe('mine\n')
	})

	it('goes to a worktree that holds only some folders', async () => {
		const { repo, stateRoot } = fixture()
		writeFileSync(join(repo, '.gitignore'), '.namzu/\n')
		mkdirSync(join(repo, 'app'))
		writeFileSync(join(repo, 'app', 'main.js'), '\n')
		commitAll(repo, 'ignore')
		mkdirSync(join(repo, '.namzu'))
		writeFileSync(join(repo, '.namzu', 'launch.json'), LAUNCH)

		const manager = await openManagedWorktrees(repo, {
			stateRoot,
			settings: { sparseFolders: ['app'] },
		})
		const made = await manager.create('task')

		expect(readFileSync(join(made.path, '.namzu', 'launch.json'), 'utf8')).toBe(LAUNCH)
	})
})

describe('removing a worktree that only holds copies', () => {
	it('goes through while every copy is as it was copied, and leaves the source alone', async () => {
		const { repo, make } = dirty()
		const { path, remove } = await make()
		await expect(remove()).resolves.toBeUndefined()
		expect(existsSync(path)).toBe(false)
		expect(readFileSync(join(repo, 'edited.txt'), 'utf8')).toBe('edited\n')
		expect(readFileSync(join(repo, 'app.local'), 'utf8')).toBe('mine\n')
	})

	it.each([
		['a copied change was edited in the worktree', 'target', 'edited.txt'],
		['a copied local file was edited in the worktree', 'target', 'app.local'],
		['the source no longer holds what was copied', 'source', 'new.txt'],
	] as const)('keeps it when %s', async (_what, where, name) => {
		const { repo, make } = dirty()
		const { path, remove } = await make()
		writeFileSync(join(where === 'target' ? path : repo, name), 'different now\n')
		await expect(remove()).resolves.toBeDefined()
		expect(existsSync(join(path, name))).toBe(true)
	})
})
