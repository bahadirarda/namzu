import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { type RunCommand, runCommand } from '../../tui/pr-status.js'
import {
	type PrRequest,
	type PushStatus,
	createProjectPush,
	readPrRequest,
	readPushTarget,
} from '../desktop-push.js'

/**
 * Where Desktop's Push button sends a branch, and what the pull request button
 * does. Real git against bare repositories on this disk; `gh` is a stand-in, so
 * nothing leaves the machine.
 */

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (dir: string, ...args: string[]) =>
	execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: ENV, stdio: 'pipe' }).trim()

function folder(): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-push-'))
	dirs.push(dir)
	return dir
}

function commit(dir: string, name: string, text = name): void {
	writeFileSync(join(dir, name), `${text}\n`)
	git(dir, 'add', name)
	git(dir, 'commit', '-q', '-m', `Add ${name}`)
}

/** A repository on `trunk` with one commit pushed to a bare `origin`. */
function repo(): { dir: string; origin: string } {
	const origin = folder()
	git(origin, 'init', '-q', '--bare', '-b', 'trunk')
	const dir = folder()
	git(dir, 'init', '-q', '-b', 'trunk')
	git(dir, 'config', 'user.name', 'Fixture')
	git(dir, 'config', 'user.email', 'fixture@example.invalid')
	git(dir, 'config', 'commit.gpgsign', 'false')
	commit(dir, 'a.txt')
	git(dir, 'remote', 'add', 'origin', origin)
	git(dir, 'push', '-q', '-u', 'origin', 'trunk')
	return { dir, origin }
}

function bare(dir: string, name: string): string {
	const other = folder()
	git(other, 'init', '-q', '--bare', '-b', 'trunk')
	git(dir, 'remote', 'add', name, other)
	return other
}

const target = (status: PushStatus) => {
	if ('blocker' in status) throw new Error(status.blocker)
	return { from: status.from, remote: status.remote, branch: status.branch }
}
const refs = (dir: string) => git(dir, 'for-each-ref', '--format=%(refname)')

describe('where a branch is pushed', () => {
	it('is the branch of its own name on origin, and follows a new branch there', async () => {
		const { dir, origin } = repo()
		git(dir, 'switch', '-q', '-c', 'feature')
		commit(dir, 'b.txt')
		const push = createProjectPush()
		const status = await push.status(dir)
		expect(status).toMatchObject({ remote: 'origin', branch: 'feature', ahead: 1 })
		await expect(push.push(dir, target(status))).resolves.toEqual({
			ok: true,
			remote: 'origin',
			branch: 'feature',
		})
		expect(git(origin, 'rev-parse', 'feature')).toBe(git(dir, 'rev-parse', 'HEAD'))
		expect(git(dir, 'rev-parse', '--abbrev-ref', 'feature@{upstream}')).toBe('origin/feature')
	})

	it('is the push remote where one is set, leaving the upstream as it is', async () => {
		const { dir, origin } = repo()
		const fork = bare(dir, 'fork')
		git(dir, 'config', 'branch.trunk.pushRemote', 'fork')
		commit(dir, 'b.txt')
		const push = createProjectPush()
		await push.push(dir, target(await push.status(dir)))
		expect(git(fork, 'rev-parse', 'trunk')).toBe(git(dir, 'rev-parse', 'HEAD'))
		expect(git(origin, 'rev-parse', 'trunk')).not.toBe(git(dir, 'rev-parse', 'HEAD'))
		expect(git(dir, 'config', 'branch.trunk.remote')).toBe('origin')
	})

	it('is never the branch a worktree was started from, whatever push.default says', async () => {
		const { dir } = repo()
		git(dir, 'config', 'push.default', 'upstream')
		const copy = join(folder(), 'copy')
		git(dir, 'worktree', 'add', '-q', '--track', '-b', 'work', copy, 'origin/trunk')
		await expect(createProjectPush().status(copy)).resolves.toMatchObject({
			from: 'work',
			remote: 'origin',
			branch: 'work',
		})
	})

	it('is nothing without a branch, a remote, or a push remote that exists', async () => {
		const { dir } = repo()
		const push = createProjectPush()
		git(dir, 'config', 'branch.trunk.pushRemote', 'gone')
		await expect(push.status(dir)).resolves.toHaveProperty('blocker')
		git(dir, 'config', '--unset', 'branch.trunk.pushRemote')
		git(dir, 'checkout', '-q', '--detach')
		await expect(push.status(dir)).resolves.toHaveProperty('blocker')
		git(dir, 'checkout', '-q', 'trunk')
		git(dir, 'remote', 'remove', 'origin')
		await expect(push.status(dir)).resolves.toEqual({
			blocker: 'This repository has no remote to push to.',
		})
	})
})

describe('the push itself', () => {
	it('sends nothing when the target is no longer the one shown', async () => {
		const { dir, origin } = repo()
		const push = createProjectPush()
		commit(dir, 'b.txt')
		const shown = target(await push.status(dir))
		git(dir, 'switch', '-q', '-c', 'other')
		const before = refs(origin)
		await expect(push.push(dir, shown)).resolves.toMatchObject({ ok: false })
		expect(refs(origin)).toBe(before)
		expect(git(origin, 'rev-parse', 'trunk')).not.toBe(git(dir, 'rev-parse', 'HEAD'))
	})

	it('is never forced: a remote that moved on refuses it, in git’s words', async () => {
		const { dir, origin } = repo()
		const push = createProjectPush()
		git(dir, 'switch', '-q', '-c', 'feature')
		commit(dir, 'b.txt')
		await push.push(dir, target(await push.status(dir)))
		const theirs = git(origin, 'rev-parse', 'feature')
		git(dir, 'reset', '-q', '--hard', 'trunk')
		commit(dir, 'c.txt')
		const outcome = await push.push(dir, target(await push.status(dir)))
		expect(outcome).toMatchObject({ ok: false })
		expect((outcome as { reason: string }).reason).toMatch(/rejected|non-fast-forward/)
		expect(git(origin, 'rev-parse', 'feature')).toBe(theirs)
	})

	it('runs the person’s pre-push hook and takes no tag along', async () => {
		const { dir, origin } = repo()
		const push = createProjectPush()
		git(dir, 'config', 'push.followTags', 'true')
		commit(dir, 'b.txt')
		git(dir, 'tag', '-a', 'v1', '-m', 'v1')
		const hook = join(dir, '.git', 'hooks', 'pre-push')
		writeFileSync(hook, '#!/bin/sh\necho "tests failed" >&2\nexit 1\n')
		chmodSync(hook, 0o755)
		const refused = await push.push(dir, target(await push.status(dir)))
		expect(refused).toMatchObject({ ok: false })
		expect((refused as { reason: string }).reason).toContain('tests failed')

		writeFileSync(hook, '#!/bin/sh\nexit 0\n')
		await expect(push.push(dir, target(await push.status(dir)))).resolves.toMatchObject({
			ok: true,
		})
		expect(git(origin, 'tag', '-l')).toBe('')
	})

	it('reads no target or request whose names git would take as an option', () => {
		expect(readPushTarget({ from: 'a', remote: '--mirror', branch: 'a' })).toBeUndefined()
		expect(readPushTarget({ from: 'a', remote: 'origin', branch: '-f' })).toBeUndefined()
		expect(
			readPrRequest({ from: 'a', remote: 'origin', branch: 'a', base: 'b', repository: 'o/n' }),
		).toBeUndefined()
	})
})

describe('the pull request', () => {
	/** `gh` answering for a repository with no open pull request. */
	function standIn(created: string[][]): RunCommand {
		return async (file, args, options) => {
			if (file !== 'gh') return runCommand(file, args, options)
			if (args[0] === 'repo')
				return {
					stdout: JSON.stringify({
						nameWithOwner: 'owner/name',
						url: 'https://host.example/owner/name',
						defaultBranchRef: { name: 'trunk' },
					}),
				}
			if (args[1] === 'list') return { stdout: '[]' }
			created.push([...args])
			return { stdout: 'https://host.example/owner/name/pull/7\n' }
		}
	}

	const request = (push: boolean): PrRequest => ({
		from: 'feature',
		remote: 'origin',
		branch: 'feature',
		base: 'trunk',
		repository: 'owner/name',
		title: '',
		body: '',
		draft: false,
		web: false,
		push,
	})

	it('pushes nothing under a button that did not say so', async () => {
		const { dir, origin } = repo()
		git(dir, 'switch', '-q', '-c', 'feature')
		commit(dir, 'b.txt')
		const created: string[][] = []
		const outcome = await createProjectPush({ run: standIn(created) }).create(dir, request(false))
		expect(outcome).toMatchObject({ ok: false })
		expect(created).toEqual([])
		expect(refs(origin)).not.toContain('refs/heads/feature')
	})

	it('pushes then creates, and keeps a secret file out of what the model reads', async () => {
		const { dir, origin } = repo()
		git(dir, 'switch', '-q', '-c', 'feature')
		commit(dir, 'b.txt', 'ordinary-change')
		mkdirSync(join(dir, '.namzu'))
		commit(dir, '.env', 'never-shown-value')
		commit(dir, '.namzu/settings.local.json', 'my-own-answers')
		const created: string[][] = []
		const suggest = vi.fn(async (_request: { diff: string; commits: string }) => 'Title\n\nBody')
		const outcome = await createProjectPush({ run: standIn(created), suggest }).create(
			dir,
			request(true),
		)
		expect(outcome).toEqual({
			ok: true,
			url: 'https://host.example/owner/name/pull/7',
			number: 7,
			pushed: true,
		})
		expect(git(origin, 'rev-parse', 'feature')).toBe(git(dir, 'rev-parse', 'HEAD'))
		const shown = suggest.mock.calls[0]?.[0].diff ?? ''
		expect(shown).toContain('ordinary-change')
		expect(shown).not.toContain('never-shown-value')
		expect(shown).not.toContain('my-own-answers')
		expect(created).toHaveLength(1)
		expect(created[0]).toEqual(expect.arrayContaining(['--title', 'Title', '--body', 'Body']))
	})

	it('says gh is missing and pushes nothing', async () => {
		const { dir, origin } = repo()
		git(dir, 'switch', '-q', '-c', 'feature')
		commit(dir, 'b.txt')
		const run: RunCommand = async (file, args, options) => {
			if (file !== 'gh') return runCommand(file, args, options)
			throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })
		}
		const outcome = await createProjectPush({ run }).create(dir, request(true))
		expect(outcome).toMatchObject({ ok: false })
		expect((outcome as { reason: string }).reason).toMatch(/Install the GitHub command line tool/)
		expect(refs(origin)).not.toContain('refs/heads/feature')
	})
})
