import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { NOTHING_TO_REVIEW, reviewMethod, reviewRequest } from '../review-request.js'

/**
 * What a review asks of the model, the same in the terminal and in Desktop: refute before
 * reporting, hand over with report_findings, and change or post nothing that was not asked for.
 */

let root: string
beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-review-request-')))
})
afterEach(() => removeTempDir(root))

const git = (...args: string[]) =>
	execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], {
		cwd: root,
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
	})

describe('how a review is done', () => {
	it('changes and posts nothing unless asked to', () => {
		const plain = reviewMethod()
		expect(plain).toContain('Level: medium.')
		expect(plain).toContain('report_findings')
		expect(plain).toContain('Change no file.')
		expect(plain).toContain('Post nothing')
		expect(plain).not.toContain('gh ')
	})

	it('asks for the fix and the outcome of each with --fix, and posts nothing for it', () => {
		const fix = reviewMethod({ fix: true })
		expect(fix).not.toContain('Change no file.')
		expect(fix).toContain('outcome')
		expect(fix).toContain('Post nothing')
	})

	it('posts on the pull request only with --comment, and changes nothing for it', () => {
		const comment = reviewMethod({ comment: true })
		expect(comment).toContain('gh api')
		expect(comment).toContain('Change no file.')
	})

	it('leaves room for what the person’s own instructions ask for, and nobody else’s', () => {
		const own = reviewMethod({ instructed: true })
		expect(own).toContain('Change no file unless the instructions above ask for it.')
		expect(own).toContain('anywhere else unless the instructions above ask for it.')
		expect(reviewMethod({ instructed: false })).toContain('Change no file.')
	})

	it('asks to look further at a higher level', () => {
		expect(reviewMethod({ level: 'low' })).not.toContain('sub-agents')
		expect(reviewMethod({ level: 'xhigh' })).toContain('sub-agents')
	})
})

describe('the request for a review of a target', () => {
	it('carries the trusted folder’s rules and what was not followed', async () => {
		git('init', '-q', '-b', 'main')
		writeFileSync(join(root, 'REVIEW.md'), 'Never skip the migrations.\n')
		writeFileSync(join(root, 'a.ts'), 'one\n')
		git('add', '-A')
		git('commit', '-qm', 'base')
		writeFileSync(join(root, 'a.ts'), 'two\n')

		const asked = async (trusted?: () => boolean) => {
			const request = await reviewRequest(root, { kind: 'uncommitted' }, trusted ? { trusted } : {})
			if ('reason' in request) throw new Error(request.reason)
			return request
		}

		const followed = await asked(() => true)
		expect(followed.prompt).toContain('Never skip the migrations.')
		expect(followed.comparison).toEqual({ kind: 'uncommitted' })
		expect((await asked()).prompt).not.toContain('Never skip the migrations.')
	})

	it('says why there is nothing to send', async () => {
		git('init', '-q', '-b', 'main')
		git('commit', '-qm', 'base', '--allow-empty')

		expect(await reviewRequest(root, { kind: 'uncommitted' })).toEqual({
			reason: NOTHING_TO_REVIEW,
		})
		// Neither is handed to git, which would read it as an option or another commit.
		expect(await reviewRequest(root, { kind: 'commit', sha: 'HEAD' })).toHaveProperty('reason')
		expect(await reviewRequest(root, { kind: 'branch', branch: '--all' })).toHaveProperty('reason')
	})

	it('compares a commit with what that commit changed', async () => {
		const sha = 'd'.repeat(40)
		const request = await reviewRequest(root, { kind: 'commit', sha })
		expect(request).toMatchObject({ comparison: { kind: 'commit', sha } })
	})
})
