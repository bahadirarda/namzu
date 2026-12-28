import { execFileSync, spawnSync } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../__fixtures__/temp-dir.js'
import { attributeSandboxFailure } from '../denial.js'
import { linkedWorktreeGitAccess } from '../linked-worktree.js'
import { buildBwrapArgs, buildLimitedSpawn } from '../provider/local.js'
import { sandboxReadOnlyPaths } from '../read-only-folders.js'

/**
 * In the confining sandbox of this system, a command writes its project and not the git hooks
 * in it, in a plain checkout and in a linked worktree. The command line is the one the local
 * provider builds; the provider's own probe of the sandbox needs a Node the profile can read,
 * which not every machine that can run the sandbox has. Skipped where there is no sandbox.
 */

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const seatbelt =
	process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')
		? ({ environment: 'macos-seatbelt', wrapperCommand: '/usr/bin/sandbox-exec' } as const)
		: undefined
const bwrap =
	process.platform === 'linux' &&
	spawnSync('/usr/bin/bwrap', [...buildBwrapArgs(tmpdir()), '--', '/bin/true']).status === 0
		? ({ environment: 'linux-bwrap', wrapperCommand: '/usr/bin/bwrap' } as const)
		: undefined
const sandbox = seatbelt ?? bwrap

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], {
		cwd,
		stdio: 'ignore',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
	})

function checkout() {
	const base = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-hooks-')))
	dirs.push(base)
	const main = join(base, 'main')
	execFileSync('git', ['init', '-q', main])
	writeFileSync(join(main, 'file'), 'one\n')
	git(main, 'add', 'file')
	git(main, 'commit', '-q', '-m', 'one')
	const side = join(base, 'side')
	git(main, 'worktree', 'add', '-q', side, '-b', 'side')
	return { main, side }
}

function run(rootDir: string, common: string, script: string) {
	if (!sandbox) throw new Error('no sandbox')
	const readOnlyPaths = sandboxReadOnlyPaths([rootDir])
	const gitAccess = linkedWorktreeGitAccess(rootDir, common)
	const built = buildLimitedSpawn({
		...sandbox,
		command: '/bin/sh',
		args: ['-c', script],
		rootDir,
		readOnly: { roots: [rootDir], paths: readOnlyPaths },
		...(gitAccess ? { gitAccess } : {}),
	})
	const ran = spawnSync(built.spawnCommand, built.spawnArgs, { cwd: rootDir, encoding: 'utf8' })
	const attribution = attributeSandboxFailure({
		environment: sandbox.environment,
		exitCode: ran.status ?? 1,
		timedOut: false,
		stderr: ran.stderr,
		allowedRoots: [rootDir],
		readOnlyPaths: [...readOnlyPaths, ...(gitAccess?.readOnly ?? [])],
	})
	return { status: ran.status, attribution }
}

describe.skipIf(!sandbox)('a confined command', () => {
	it.each(['main', 'side'] as const)(
		'reads git and writes its project but no hook: %s',
		(which) => {
			const tree = checkout()
			const common = join(tree.main, '.git')
			const hook = join(common, 'hooks', 'pre-commit')

			const read = run(tree[which], common, `grep -q refs/heads '${join(common, 'HEAD')}'`)
			const planted = run(tree[which], common, `echo 'echo planted' > '${hook}'`)
			const wrote = run(tree[which], common, 'echo two > written')

			expect(read.status).toBe(0)
			expect(planted.status).not.toBe(0)
			expect(existsSync(hook)).toBe(false)
			expect(planted.attribution?.message).toContain('.git')
			expect(wrote.status).toBe(0)
			expect(readFileSync(join(tree[which], 'written'), 'utf8')).toBe('two\n')
		},
	)

	it.each(['.agents', '.namzu', '.aws'])('reads %s and writes nothing in it', (name) => {
		const tree = checkout()
		const folder = join(tree.main, name)
		mkdirSync(folder)
		writeFileSync(join(folder, 'kept'), 'as it was\n')
		const common = join(tree.main, '.git')

		const read = run(tree.main, common, `grep -q 'as it was' '${join(folder, 'kept')}'`)
		const changed = run(tree.main, common, `echo changed > '${join(folder, 'kept')}'`)
		const added = run(tree.main, common, `echo new > '${join(folder, 'added')}'`)

		expect(read.status).toBe(0)
		expect(changed.status).not.toBe(0)
		expect(added.status).not.toBe(0)
		expect(readFileSync(join(folder, 'kept'), 'utf8')).toBe('as it was\n')
		expect(existsSync(join(folder, 'added'))).toBe(false)
	})
})
