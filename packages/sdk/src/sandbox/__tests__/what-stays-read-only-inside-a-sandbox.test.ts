import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { linkedWorktreeGitAccess } from '../linked-worktree.js'
import { buildBwrapArgs, buildSeatbeltProfile } from '../provider/local.js'
import { sandboxReadOnlyPaths } from '../read-only-folders.js'

/**
 * A command that may write its working folder must not be able to write what
 * runs or grants rights after the sandbox is gone: git's hooks and settings,
 * and the folders a later session reads its instructions from.
 */

const made: string[] = []
afterEach(() => {
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function scratch(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-ro-')))
	made.push(dir)
	return dir
}

const put = (path: string, text = '') => writeFileSync(path, text)

/** A repository and a linked worktree of it, as git lays them out. */
function repositoryWithWorktree() {
	const base = scratch()
	const common = join(base, 'main', '.git')
	const top = join(base, 'copy')
	const admin = join(common, 'worktrees', 'copy')
	mkdirSync(admin, { recursive: true })
	mkdirSync(join(common, 'hooks'))
	mkdirSync(top)
	put(join(common, 'HEAD'), 'ref: refs/heads/main\n')
	put(join(admin, 'HEAD'), 'ref: refs/heads/copy\n')
	put(join(admin, 'commondir'), '../..\n')
	put(join(admin, 'gitdir'), `${join(top, '.git')}\n`)
	put(join(top, '.git'), `gitdir: ${admin}\n`)
	return { base, common, top, admin }
}

describe('the folders a confined command may not write', () => {
	it('covers git and the agent folders of the working folder, before they exist too', () => {
		const root = scratch()

		expect(sandboxReadOnlyPaths([root]).sort()).toEqual(
			['.agents', '.aws', '.git', '.namzu'].map((name) => join(root, name)),
		)
	})

	it('follows a linked worktree’s .git file to where its hooks and settings are', () => {
		const { top, admin, common } = repositoryWithWorktree()

		const paths = sandboxReadOnlyPaths([top])

		expect(paths).toContain(admin)
		expect(paths).toContain(common)
	})

	it('follows a link, but never one that would take the writable folder with it', () => {
		const root = scratch()
		const elsewhere = scratch()
		symlinkSync(elsewhere, join(root, '.agents'))
		symlinkSync(root, join(root, '.namzu'))

		const paths = sandboxReadOnlyPaths([root])

		expect(paths).toContain(elsewhere)
		expect(paths).not.toContain(root)
	})

	it('makes nothing read-only that a hand-written .git file merely names', () => {
		const root = scratch()
		const elsewhere = scratch()
		put(join(root, '.git'), `gitdir: ${elsewhere}\n`)

		expect(sandboxReadOnlyPaths([root])).not.toContain(elsewhere)
	})

	it('leaves a folder writable when the host named it as one', () => {
		const root = scratch()
		mkdirSync(join(root, '.namzu'))

		expect(sandboxReadOnlyPaths([root, join(root, '.namzu')])).not.toContain(join(root, '.namzu'))
	})
})

describe('a sandbox rooted in a linked worktree', () => {
	it('may write the shared git folder, but not what says what git runs', () => {
		const { top, common, admin } = repositoryWithWorktree()

		const access = linkedWorktreeGitAccess(top, common)

		expect(access?.writable).toBe(common)
		for (const path of [
			join(common, 'config'),
			join(common, 'hooks'),
			join(common, 'HEAD'),
			join(admin, 'gitdir'),
			join(admin, 'commondir'),
			join(top, '.git'),
		]) {
			expect(access?.readOnly, path).toContain(path)
		}
	})

	it('gets no access from a .git file the repository does not name back', () => {
		const { base, common, admin } = repositoryWithWorktree()
		const forged = join(base, 'forged')
		mkdirSync(forged)
		put(join(forged, '.git'), `gitdir: ${admin}\n`)

		expect(linkedWorktreeGitAccess(forged, common)).toBeUndefined()
	})

	it('writes the denials after the allowances, which is what makes them win', () => {
		const { top, common } = repositoryWithWorktree()
		const access = linkedWorktreeGitAccess(top, common)
		const paths = sandboxReadOnlyPaths([top])
		const profile = buildSeatbeltProfile([], undefined, access, {
			roots: [top],
			paths,
		}).split('\n')

		const allowed = profile.indexOf(`(allow file-write* (subpath "${common}"))`)
		const denied = profile.indexOf(`(deny file-write* (subpath "${join(common, 'hooks')}"))`)
		expect(allowed).toBeGreaterThan(-1)
		expect(denied).toBeGreaterThan(allowed)
		expect(profile).toContain(`(deny file-write* (subpath "${join(top, '.agents')}"))`)
	})

	it('mounts the same paths read-only on top of the writable ones on Linux', () => {
		const { top, common } = repositoryWithWorktree()
		mkdirSync(join(top, '.agents'))
		const access = linkedWorktreeGitAccess(top, common)

		const args = buildBwrapArgs(top, [], access, {
			roots: [top],
			paths: sandboxReadOnlyPaths([top]),
		})

		const mount = (flag: string, path: string) =>
			args.findIndex((arg, at) => arg === flag && args[at + 1] === path)
		expect(mount('--ro-bind', join(top, '.agents'))).toBeGreaterThan(mount('--bind', top))
		expect(mount('--ro-bind', join(common, 'hooks'))).toBeGreaterThan(mount('--ro-bind', common))
	})
})
