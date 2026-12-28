import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { attributeSandboxFailure } from '../denial.js'
import { buildBwrapArgs, buildSeatbeltProfile } from '../provider/local.js'
import { sandboxReadOnlyPaths } from '../read-only-folders.js'

/**
 * `.git`, `.agents`, `.namzu` and `.aws` inside a writable folder are read and not written by a
 * confined command: what they hold runs, or is obeyed, after the sandbox is gone.
 */

let base: string
beforeEach(() => {
	base = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-readonly-')))
})
afterEach(() => removeTempDir(base))

const folder = (...parts: string[]) => {
	const path = join(base, ...parts)
	mkdirSync(path, { recursive: true })
	return path
}
const four = (root: string) => ['.git', '.agents', '.namzu', '.aws'].map((name) => join(root, name))

describe('which paths a confined command may not write', () => {
	it('lists the four names in every writable folder, those not made yet too', () => {
		const project = folder('project')
		folder('project', '.git')
		const added = folder('added')

		expect(sandboxReadOnlyPaths([project, added])).toEqual([...four(project), ...four(added)])
	})

	it('follows a linked worktree’s .git file to its git folder and the shared one', () => {
		const shared = folder('main', '.git')
		const own = folder('main', '.git', 'worktrees', 'side')
		writeFileSync(join(own, 'HEAD'), 'ref: refs/heads/side\n')
		writeFileSync(join(own, 'commondir'), '../..\n')
		const side = folder('side')
		writeFileSync(join(side, '.git'), `gitdir: ${own}\n`)

		expect(sandboxReadOnlyPaths([side])).toEqual(
			expect.arrayContaining([...four(side), own, shared]),
		)
	})

	it('follows no .git file that names something other than a git folder', () => {
		const elsewhere = folder('notes')
		const project = folder('project')
		writeFileSync(join(project, '.git'), `gitdir: ${elsewhere}\n`)

		expect(sandboxReadOnlyPaths([project])).toEqual(four(project))
	})

	it('lists a link and what it names, unless that would take a writable folder with it', () => {
		const settings = folder('settings')
		const project = folder('project')
		symlinkSync(settings, join(project, '.agents'))
		symlinkSync(base, join(project, '.aws'))

		const [git, agents, namzu, aws] = four(project)
		expect(sandboxReadOnlyPaths([project])).toEqual([git, agents, settings, namzu, aws])
	})

	it('keeps a folder writable that the host named itself', () => {
		const project = folder('project')
		const agents = folder('project', '.agents')

		expect(sandboxReadOnlyPaths([project, agents])).not.toContain(agents)
	})
})

describe('how each sandbox is told', () => {
	it('denies writing them after every rule that allows writing', () => {
		const project = folder('project')
		const readOnly = { roots: [project], paths: sandboxReadOnlyPaths([project]) }
		const lines = buildSeatbeltProfile([], undefined, undefined, readOnly).split('\n')
		const denied = lines.indexOf(`(deny file-write* (subpath "${join(project, '.git')}"))`)

		expect(denied).toBeGreaterThan(
			lines.lastIndexOf('(allow file-write* (subpath "/private/var/tmp"))'),
		)
		for (const path of four(project))
			expect(lines).toContain(`(deny file-write* (subpath "${path}"))`)
		// A folder renamed away would take them with it.
		expect(lines).toContain(
			`(deny file-write-unlink (require-all (vnode-type DIRECTORY) (literal "${project}")))`,
		)
	})

	it('mounts the ones that exist read-only over the writable folder', () => {
		const project = folder('project')
		folder('project', '.git')
		const readOnly = { roots: [project], paths: sandboxReadOnlyPaths([project]) }
		const args = buildBwrapArgs(project, [], undefined, readOnly)
		const mounts = args.flatMap((arg, at) =>
			arg === '--ro-bind' || arg === '--bind' ? [`${arg} ${args[at + 1]}`] : [],
		)

		expect(mounts.indexOf(`--ro-bind ${join(project, '.git')}`)).toBeGreaterThan(
			mounts.indexOf(`--bind ${project}`),
		)
		// What is not there cannot be mounted over.
		expect(mounts.join('\n')).not.toContain(join(project, '.aws'))
	})
})

describe('the note on a refused write', () => {
	const attribute = (output: { stdout?: string; stderr?: string }, kept: string) =>
		attributeSandboxFailure({
			environment: 'macos-seatbelt',
			exitCode: 1,
			timedOut: false,
			stderr: '',
			...output,
			allowedRoots: ['/work/a project'],
			readOnlyPaths: [kept],
		})

	it('is given when the refusal went to the merged output and the path has a space', () => {
		const kept = '/work/a project/.git'
		const note = attribute(
			{ stdout: `sh: ${kept}/hooks/pre-commit: Operation not permitted\n` },
			kept,
		)
		expect(note?.message).toContain('.git')
		expect(note).toEqual(attribute({ stderr: 'sh: .git/config: Operation not permitted\n' }, kept))
	})

	it('is not the same for a folder of that name deeper down', () => {
		const kept = '/work/a project/.git'
		const nested = attribute(
			{ stderr: 'sh: /work/a project/vendor/x/.git/config: Operation not permitted\n' },
			kept,
		)
		expect(nested).not.toEqual(
			attribute({ stderr: `sh: ${kept}/config: Operation not permitted\n` }, kept),
		)
	})
})
