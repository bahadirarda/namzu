import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { type CommandShell, hostShellSpawn } from '../command-shell.js'

const posix: CommandShell = { path: '/bin/sh', dialect: 'bash' } as CommandShell

describe('the POSIX shell spawn keeps git from opening an editor', () => {
	it("sets GIT_EDITOR=true, replacing the person's own and dropping bash startup files", () => {
		const spawned = hostShellSpawn(
			'git commit',
			{ A: '1', BASH_ENV: 'x', GIT_EDITOR: 'vim' },
			posix,
		)
		expect(spawned.args).toEqual(['-c', 'git commit'])
		expect(spawned.env).toEqual({
			A: '1',
			GIT_EDITOR: 'true',
			GCM_INTERACTIVE: 'never',
			GH_PROMPT_DISABLED: '1',
			GIT_TERMINAL_PROMPT: '0',
			SSH_ASKPASS_REQUIRE: 'never',
		})
	})

	it.skipIf(process.platform === 'win32')(
		'a real bare `git commit` with no message exits instead of waiting for an editor',
		async () => {
			const dir = mkdtempSync(join(tmpdir(), 'namzu-git-editor-'))
			const spawned = hostShellSpawn(
				'git init -q . && git add f && git commit',
				{
					PATH: process.env.PATH ?? '/usr/bin:/bin',
					HOME: dir,
					GIT_CONFIG_NOSYSTEM: '1',
					GIT_AUTHOR_NAME: 't',
					GIT_AUTHOR_EMAIL: 't@example.invalid',
					GIT_COMMITTER_NAME: 't',
					GIT_COMMITTER_EMAIL: 't@example.invalid',
					// Without the fix git would run this, which never ends.
					VISUAL: 'sleep 100000',
					EDITOR: 'sleep 100000',
				},
				posix,
			)
			writeFileSync(join(dir, 'f'), 'x')
			const code = await new Promise<number | null>((resolve, reject) => {
				const child = spawn(spawned.file as string, [...spawned.args], {
					cwd: dir,
					env: spawned.env,
					stdio: ['ignore', 'pipe', 'pipe'],
				})
				child.on('error', reject)
				child.on('close', resolve)
			})
			// The empty message aborts the commit; the point is that it ended.
			expect(code).not.toBeNull()
		},
	)
})
