import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { createProjectGit, runGit } from '../../commands/desktop-host-header.js'
import { lookupPr, runCommand } from '../../tui/pr-status.js'
import { headBranch } from './head-branch.js'

let root: string
let repo: string
const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

function init(path: string): string {
	mkdirSync(path, { recursive: true })
	git(path, 'init', '-q', '-b', 'main')
	git(path, 'config', 'user.name', 'M')
	git(path, 'config', 'user.email', 'm@example.invalid')
	return path
}

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-head-'))
	repo = init(join(root, 'repo'))
	writeFileSync(join(repo, 'a.txt'), 'a')
	git(repo, 'add', 'a.txt')
	git(repo, 'commit', '-q', '-m', 'first one')
})
afterAll(() => removeTempDir(root))

describe('the branch read from HEAD', () => {
	it('is what git says, from the top, a subfolder, a linked worktree and before a commit', () => {
		const sub = join(repo, 'deep', 'er')
		mkdirSync(sub, { recursive: true })
		const linked = join(root, 'linked')
		git(repo, 'worktree', 'add', '-q', '-b', 'side/one', linked)
		const unborn = init(join(root, 'unborn'))
		for (const folder of [repo, sub, linked, unborn])
			expect(headBranch(folder), folder).toBe(git(folder, 'symbolic-ref', '--short', 'HEAD'))
	})

	it('follows a link to where the folder really is', () => {
		const other = init(join(root, 'other'))
		git(other, 'symbolic-ref', 'HEAD', 'refs/heads/elsewhere')
		mkdirSync(join(other, 'inside'))
		const link = join(repo, 'link')
		symlinkSync(join(other, 'inside'), link, 'junction')
		expect(headBranch(link)).toBe('elsewhere')
	})

	it('leaves to git whatever it cannot read plainly', () => {
		const detached = init(join(root, 'detached'))
		git(detached, 'commit', '-q', '--allow-empty', '-m', 'one')
		git(detached, 'checkout', '-q', '--detach')
		const reftable = init(join(root, 'reftable'))
		writeFileSync(join(reftable, '.git', 'HEAD'), 'ref: refs/heads/.invalid\n')
		const half = join(repo, 'half')
		mkdirSync(join(half, '.git'), { recursive: true })
		const bare = join(repo, 'bare')
		mkdirSync(join(bare, 'objects'), { recursive: true })
		writeFileSync(join(bare, 'HEAD'), 'ref: refs/heads/planted\n')
		const plain = join(root, 'plain')
		mkdirSync(plain)
		for (const folder of [detached, reftable, half, bare, plain, join(repo, 'gone')])
			expect(headBranch(folder), folder).toBeUndefined()
		expect(headBranch(repo, { GIT_DIR: join(root, 'x') })).toBeUndefined()
	})

	it('starts no git for the line under the box on the default branch', async () => {
		const asked: string[] = []
		const found = await lookupPr((file, args, options) => {
			asked.push(`${file} ${args.join(' ')}`)
			return runCommand(file, args, options)
		}, repo)
		expect(found).toMatchObject({ branch: 'main', failed: false })
		expect(asked).toEqual([])
	})

	it('starts one git, for the subject, for the session panel', async () => {
		const asked: string[] = []
		const read = createProjectGit({
			run: (args, cwd) => {
				asked.push(args.join(' '))
				return runGit(args, cwd)
			},
		})
		expect(await read(repo)).toEqual({ branch: 'main', subject: 'first one' })
		expect(asked).toEqual(['log -1 --format=%s'])
	})
})
