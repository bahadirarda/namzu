import type * as ChildProcess from 'node:child_process'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDirs } from '../../__fixtures__/temp-dir.js'
import { NOOP_LOGGER } from '../../utils/log/create-logger.js'
import { LocalSandboxProvider, buildBwrapArgs } from '../provider/local.js'

/**
 * A command run by the local sandbox itself writes its project and not the git hooks in it.
 *
 * The provider picks its sandbox by starting Node inside it, which a Node installed outside
 * what the macOS profile can read cannot do. That one start is answered here, so the commands
 * below run in the real sandbox of this system whatever Node runs the test.
 */

vi.mock('node:child_process', async (actual) => {
	const real = await actual<typeof ChildProcess>()
	return {
		...real,
		spawnSync: ((command: string, args: readonly string[], options: object) =>
			process.platform === 'darwin' && args.at(-1)?.includes('namzu-sandbox-spawn-probe')
				? { status: 0, signal: null, stdout: 'namzu-sandbox-spawn-probe' }
				: real.spawnSync(command, args, options)) as typeof real.spawnSync,
	}
})

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const confines =
	(process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')) ||
	(process.platform === 'linux' &&
		spawnSync('/usr/bin/bwrap', [...buildBwrapArgs(tmpdir()), '--', '/bin/true']).status === 0)

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], {
		cwd,
		stdio: 'ignore',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
	})

describe.skipIf(!confines)('a command of the local sandbox', () => {
	it.for(['main', 'side'] as const)(
		'writes its project but plants no hook: %s',
		async (which, t) => {
			const base = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-local-hooks-')))
			dirs.push(base)
			const trees = { main: join(base, 'main'), side: join(base, 'side') }
			execFileSync('git', ['init', '-q', trees.main])
			writeFileSync(join(trees.main, 'file'), 'one\n')
			git(trees.main, 'add', 'file')
			git(trees.main, 'commit', '-q', '-m', 'one')
			git(trees.main, 'worktree', 'add', '-q', trees.side, '-b', 'side')
			const common = join(trees.main, '.git')
			const hook = join(common, 'hooks', 'pre-commit')

			const provider = new LocalSandboxProvider(NOOP_LOGGER, { linkedWorktreesOf: common })
			// Where the Linux probe itself declines the sandbox there is nothing to hold.
			t.skip(provider.environment !== 'macos-seatbelt' && provider.environment !== 'linux-bwrap')
			const sandbox = await provider.create({ workingDirectory: trees[which] })
			try {
				const planted = await sandbox.exec('/bin/sh', ['-c', `echo 'echo planted' > '${hook}'`])
				const wrote = await sandbox.exec('/bin/sh', ['-c', 'echo two > written'])

				expect(planted.exitCode).not.toBe(0)
				expect(existsSync(hook)).toBe(false)
				expect(wrote.exitCode).toBe(0)
				expect(existsSync(join(trees[which], 'written'))).toBe(true)
			} finally {
				await sandbox.destroy()
			}
		},
	)
})
