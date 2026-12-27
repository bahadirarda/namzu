import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { deleteListedWorktree, listWorktrees } from './inventory.js'
import { openManagedWorktrees } from './managed.js'

/**
 * What removing a worktree would lose, and the refusals that stand between a
 * person's work and a deletion they were not shown. Real Git in a folder of
 * the test's own.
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

async function fixture() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-inventory-'))
	dirs.push(root)
	const repo = join(root, 'repo')
	const stateRoot = join(root, 'state')
	mkdirSync(repo)
	mkdirSync(stateRoot)
	git(repo, 'init', '-q')
	writeFileSync(join(repo, 'tracked.txt'), 'committed\n')
	writeFileSync(join(repo, '.gitignore'), 'build/\n')
	commitAll(repo, 'initial')
	const manager = await openManagedWorktrees(repo, { stateRoot })
	const made = await manager.create('task')
	const listed = async () => {
		const found = (await listWorktrees(repo, { stateRoot })).find((item) => item.name === 'task')
		if (!found) throw new Error('the worktree is not listed')
		return found
	}
	const remove = (item: { path: string; token: string }, cwd = repo) =>
		deleteListedWorktree(cwd, item, { stateRoot })
	return { repo, stateRoot, manager, path: made.path, listed, remove }
}

describe('deleting a listed worktree', () => {
	it('shows what would be lost, and deletes it with the branch left in place', async () => {
		const { repo, path, listed, remove } = await fixture()
		writeFileSync(join(path, 'tracked.txt'), 'changed\n')
		mkdirSync(join(path, 'build'))
		writeFileSync(join(path, 'build', 'out.txt'), 'ignored\n')
		const shown = await listed()
		expect(shown.losses.changed).toContain('tracked.txt')
		expect(shown.losses.ignored.join()).toContain('build')
		await remove(shown)
		expect(existsSync(path)).toBe(false)
		expect(git(repo, 'rev-parse', '--verify', 'refs/heads/namzu/task')).not.toBe('')
		expect(readFileSync(join(repo, 'tracked.txt'), 'utf8')).toBe('committed\n')
	})

	it('refuses when a file was written after it was shown, even one already listed', async () => {
		const { path, listed, remove } = await fixture()
		writeFileSync(join(path, 'tracked.txt'), 'first edit\n')
		const shown = await listed()
		writeFileSync(join(path, 'tracked.txt'), 'second edit, longer\n')
		await expect(remove(shown)).rejects.toThrow(/changed since it was shown/)
		writeFileSync(join(path, 'new.txt'), 'new\n')
		await expect(remove(shown)).rejects.toThrow(/changed since it was shown/)
		expect(readFileSync(join(path, 'tracked.txt'), 'utf8')).toBe('second edit, longer\n')
	})

	it('refuses while something works in it, and from inside it', async () => {
		const { path, manager, listed, remove } = await fixture()
		const release = await manager.hold('task', 'another-session', path)
		const held = await listed()
		expect(held.holders).toContain('another-session')
		await expect(remove(held)).rejects.toThrow(/still working/)
		await release()
		await expect(remove(await listed(), path)).rejects.toThrow(/open in that worktree/)
		expect(existsSync(path)).toBe(true)
	})

	it('refuses a folder holding another repository, and a path Namzu did not make', async () => {
		const { repo, path, listed, remove } = await fixture()
		const nested = join(path, 'vendor')
		mkdirSync(nested)
		git(nested, 'init', '-q')
		writeFileSync(join(nested, 'own.txt'), 'only here\n')
		const shown = await listed()
		await expect(remove(shown)).rejects.toThrow(/another Git repository/)
		expect(readFileSync(join(nested, 'own.txt'), 'utf8')).toBe('only here\n')

		const theirs = join(repo, '..', 'theirs')
		git(repo, 'worktree', 'add', '-q', '-b', 'mine', theirs)
		await expect(remove({ path: theirs, token: shown.token })).rejects.toThrow(
			/not a worktree Namzu made/,
		)
		expect(existsSync(theirs)).toBe(true)
	})
})

describe('removing a worktree unasked', () => {
	const checkout = (repo: string, path: string) => ({
		path,
		branch: 'namzu/task',
		baseCommit: git(repo, 'rev-parse', 'HEAD'),
	})

	it.each([
		[
			'a changed file',
			(path: string) => writeFileSync(join(path, 'tracked.txt'), 'changed\n'),
			/not committed/,
		],
		[
			'an ignored file',
			(path: string) => {
				mkdirSync(join(path, 'build'))
				writeFileSync(join(path, 'build', 'out.txt'), 'ignored\n')
			},
			/git ignores/,
		],
		[
			'an unfinished merge',
			(path: string) => {
				const admin = git(path, 'rev-parse', '--absolute-git-dir')
				writeFileSync(join(admin, 'MERGE_HEAD'), `${git(path, 'rev-parse', 'HEAD')}\n`)
			},
			/unfinished/,
		],
		[
			'a commit no branch holds',
			(path: string) => {
				git(path, 'checkout', '-q', '--detach')
				writeFileSync(join(path, 'tracked.txt'), 'kept only here\n')
				commitAll(path, 'detached')
			},
			/no branch holds/,
		],
		['a lock of the person’s', (path: string) => git(path, 'worktree', 'lock', path), /locked/],
	])('keeps one with %s, saying why', async (_what, change, reason) => {
		const { repo, path, manager } = await fixture()
		const before = checkout(repo, path)
		change(path)
		await expect(manager.removeIfSafe(before)).resolves.toMatch(reason)
		expect(existsSync(path)).toBe(true)
	})

	it('removes an untouched one, and its branch', async () => {
		const { repo, path, manager } = await fixture()
		await expect(manager.removeIfSafe(checkout(repo, path))).resolves.toBeUndefined()
		expect(existsSync(path)).toBe(false)
		expect(git(repo, 'branch', '--list', 'namzu/task')).toBe('')
	})
})
