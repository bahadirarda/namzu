import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'

/** What `namzu review` sends for a target is what `/review` sends for it, the repository's rules too. */

const sent = vi.hoisted(() => [] as string[])
vi.mock('../exec.js', () => ({
	execHandler: () => async (args: { rawArgs: readonly string[] }) => {
		sent.push(args.rawArgs.at(-1) ?? '')
		return 0
	},
}))

const { reviewCommand } = await import('../review.js')

const roots: string[] = []
afterEach(() => {
	sent.length = 0
	vi.unstubAllEnvs()
	for (const root of roots.splice(0)) removeTempDir(root)
})

describe('namzu review', () => {
	it('follows REVIEW.md of a folder accepted for this run', async () => {
		const root = mkdtempSync(join(tmpdir(), 'namzu-review-rules-'))
		roots.push(root)
		const repo = join(root, 'repo')
		mkdirSync(repo)
		mkdirSync(join(root, 'home'))
		vi.stubEnv('NAMZU_HOME', join(root, 'home'))
		const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' })
		git('init', '-q', '-b', 'main')
		writeFileSync(join(repo, 'a.txt'), 'one\n')
		writeFileSync(join(repo, 'REVIEW.md'), 'Look at the error paths first.\n')
		git('add', '.')
		git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'one')
		writeFileSync(join(repo, 'a.txt'), 'two\n')

		const code = await reviewCommand.handler({
			rawArgs: ['--trust', '--cwd', repo, '--uncommitted'],
		} as unknown as Parameters<typeof reviewCommand.handler>[0])

		expect(code).toBe(0)
		expect(sent).toHaveLength(1)
		expect(sent[0]).toContain('Look at the error paths first.')
	})
})
