import { describe, expect, it } from 'vitest'

import type { RunCommand } from '../../tui/pr-status.js'
import { type PrActionRequest, projectPrAction, readPrAction } from '../desktop-host-pr-actions.js'

/**
 * What a person presses on a pull request. Each press is for the pull request the panel showed:
 * GitHub is asked again first, and nothing is sent when that is no longer the one.
 */

const URL = 'https://github.com/o/r/pull/7'
const HEAD = 'a'.repeat(40)
const MOVED = 'b'.repeat(40)

interface GitHub {
	/** The branch's pull request as it is now. */
	number?: number
	url?: string
	head?: string
	base?: string
	/** What the pull request says of its standing, over the plain open one. */
	pr?: Record<string, unknown>
	/** What the repository says, over one that allows everything to a writer. */
	repository?: Record<string, unknown>
}

/** A stand-in for `gh`: answers the reads, and keeps every command that would change something. */
function github(at: GitHub = {}) {
	const sent: (readonly string[])[] = []
	const url = at.url ?? URL
	const head = at.head ?? HEAD
	const run: RunCommand = async (file, args) => {
		if (file === 'git') return { stdout: '' }
		if (args[0] === 'pr' && args[1] === 'view') {
			return {
				stdout: JSON.stringify({
					number: at.number ?? 7,
					url,
					id: 'PR_1',
					headRefOid: head,
					statusCheckRollup: [],
					reviews: [],
				}),
			}
		}
		const query = args.find((arg) => arg.startsWith('query=')) ?? ''
		if (query.includes('reviewThreads'))
			return {
				stdout: JSON.stringify({
					data: {
						repository: {
							viewerPermission: 'WRITE',
							squashMergeAllowed: true,
							autoMergeAllowed: true,
							...at.repository,
							pullRequest: {
								state: 'OPEN',
								headRefOid: head,
								baseRefName: at.base ?? 'main',
								mergeStateStatus: 'UNSTABLE',
								reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] },
								...at.pr,
							},
						},
					},
				}),
			}
		if (query.includes('viewerDefaultMergeMethod'))
			return { stdout: JSON.stringify({ data: { repository: at.repository ?? {} } }) }
		sent.push(args)
		return { stdout: '' }
	}
	return { run, sent }
}

const merge = (more: Partial<PrActionRequest> = {}) =>
	({ number: 7, action: 'merge', head: HEAD, base: 'main', ...more }) as PrActionRequest

describe('what counts as a press', () => {
	it('takes a merge only with the commit and base the person was shown', () => {
		expect(readPrAction({ action: 'merge', number: 7, head: HEAD, base: 'main' })).toEqual(merge())
		expect(readPrAction({ action: 'merge', number: 7, base: 'main' })).toBeUndefined()
		expect(readPrAction({ action: 'merge', number: 7, head: HEAD })).toBeUndefined()
		expect(readPrAction({ action: 'merge', number: 7, head: 'main', base: 'main' })).toBeUndefined()
		expect(readPrAction({ action: 'ready', number: 0 })).toBeUndefined()
		expect(readPrAction({ action: 'close', number: 7 })).toBeUndefined()
	})

	it('lets only an approval say nothing, and a reply or a thread only by its own id', () => {
		const review = { action: 'review', number: 7, head: HEAD, body: ' ' }
		expect(readPrAction({ ...review, verdict: 'approve' })).toMatchObject({ body: '' })
		expect(readPrAction({ ...review, verdict: 'request_changes' })).toBeUndefined()
		expect(readPrAction({ ...review, verdict: 'comment' })).toBeUndefined()
		expect(readPrAction({ action: 'reply', number: 7, threadId: 'T_1', body: ' ' })).toBeUndefined()
		expect(readPrAction({ action: 'resolve', number: 7, threadId: 'a b' })).toBeUndefined()
		expect(readPrAction({ action: 'resolve', number: 7, threadId: 'T_1', url: URL })).toEqual({
			action: 'resolve',
			number: 7,
			threadId: 'T_1',
			url: URL,
		})
	})
})

describe('a press on a pull request', () => {
	it('sends nothing when the branch has another pull request by now', async () => {
		for (const at of [{ number: 8 }, { url: 'https://github.com/other/r/pull/7' }]) {
			const gh = github(at)
			const answer = await projectPrAction('/p', { number: 7, action: 'ready', url: URL }, gh.run)
			expect(answer).toMatchObject({ ok: false })
			expect(gh.sent).toEqual([])
		}
	})

	it.each([
		['the head moved', { head: MOVED }, undefined],
		['it is aimed at another base', { base: 'release' }, undefined],
		['it was closed', { pr: { state: 'CLOSED' } }, undefined],
		['it conflicts', { pr: { mergeable: 'CONFLICTING' } }, /conflict/i],
		['the branch is behind', { pr: { mergeStateStatus: 'BEHIND' } }, /behind/i],
		['a rule holds it back', { pr: { mergeStateStatus: 'BLOCKED' } }, /rule/i],
	])('merges nothing when %s', async (_, at, said) => {
		const gh = github(at as GitHub)
		const answer = await projectPrAction('/p', merge(), gh.run)
		expect(answer).toMatchObject({
			ok: false,
			...(said ? { reason: expect.stringMatching(said) } : {}),
		})
		expect(gh.sent).toEqual([])
	})

	it('merges the commit the person saw, squashed where the repository allows it', async () => {
		const gh = github()
		await expect(projectPrAction('/p', merge(), gh.run)).resolves.toEqual({ ok: true })
		expect(gh.sent).toEqual([['pr', 'merge', URL, '--squash', '--match-head-commit', HEAD]])
	})

	it.each([
		['REBASE', '--rebase'],
		['MERGE', '--merge'],
	])('merges the repository’s own way (%s) where it cannot squash', async (method, flag) => {
		const gh = github({
			repository: { squashMergeAllowed: false, viewerDefaultMergeMethod: method },
		})
		await projectPrAction('/p', merge(), gh.run)
		expect(gh.sent[0]).toContain(flag)
		expect(gh.sent[0]).not.toContain('--squash')
	})

	it('puts it in the merge queue, or has it merged when ready, without merging it now', async () => {
		const queued = github({ pr: { mergeStateStatus: 'BLOCKED', isMergeQueueEnabled: true } })
		await projectPrAction('/p', merge({ action: 'enqueue' }), queued.run)
		expect(queued.sent).toEqual([['pr', 'merge', URL, '--auto', '--match-head-commit', HEAD]])

		const waiting = github({ pr: { mergeStateStatus: 'BLOCKED' } })
		await projectPrAction('/p', merge({ action: 'auto-merge' }), waiting.run)
		expect(waiting.sent[0]).toEqual(expect.arrayContaining(['--auto', '--squash']))

		const off = github({ repository: { autoMergeAllowed: false } })
		await expect(
			projectPrAction('/p', merge({ action: 'auto-merge' }), off.run),
		).resolves.toMatchObject({ ok: false })
		expect(off.sent).toEqual([])
	})

	it.each(['CLEAN', 'UNSTABLE', 'HAS_HOOKS'])(
		'turns on no merge when ready where GitHub would merge at once (%s)',
		async (state) => {
			const gh = github({ pr: { mergeStateStatus: state } })
			await expect(
				projectPrAction('/p', merge({ action: 'auto-merge' }), gh.run),
			).resolves.toMatchObject({ ok: false, reason: 'It can be merged now.' })
			expect(gh.sent).toEqual([])
		},
	)

	it('sends a reply as words, also one that begins like a file name', async () => {
		const gh = github()
		await projectPrAction(
			'/p',
			{ number: 7, action: 'reply', threadId: 'T_1', body: '@.env' },
			gh.run,
		)
		const [command = []] = gh.sent
		expect(command[command.indexOf('body=@.env') - 1]).toBe('-f')
		expect(command).toContain('thread=T_1')
	})

	it('submits a review for the commit that was read, and not for a later one', async () => {
		const review: PrActionRequest = {
			number: 7,
			action: 'review',
			head: HEAD,
			verdict: 'request_changes',
			body: 'Not yet.',
		}
		const gh = github()
		await expect(projectPrAction('/p', review, gh.run)).resolves.toEqual({ ok: true })
		expect(gh.sent[0]).toEqual(
			expect.arrayContaining([
				'repos/o/r/pulls/7/reviews',
				'event=REQUEST_CHANGES',
				`commit_id=${HEAD}`,
				'body=Not yet.',
			]),
		)

		const moved = github({ head: MOVED })
		await expect(projectPrAction('/p', review, moved.run)).resolves.toMatchObject({ ok: false })
		expect(moved.sent).toEqual([])
	})

	it('answers with what gh itself said when it refuses', async () => {
		const gh = github()
		const run: RunCommand = async (file, args, options) => {
			if (args[1] === 'ready')
				throw Object.assign(new Error('gh failed'), { stderr: 'must be a collaborator' })
			return gh.run(file, args, options)
		}
		await expect(projectPrAction('/p', { number: 7, action: 'ready' }, run)).resolves.toEqual({
			ok: false,
			reason: 'must be a collaborator',
		})
	})
})
