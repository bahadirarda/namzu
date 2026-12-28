import { describe, expect, it } from 'vitest'

import type { RunCommand } from '../../tui/pr-status.js'
import { projectPrReview } from '../desktop-host-pr.js'

/**
 * What the pull request panel reads: the comments still open at their lines, the words of reviews
 * that still stand, and where the pull request stands.
 */

const URL = 'https://github.com/o/r/pull/7'
const HEAD = 'a'.repeat(40)

const comment = (body: string, more: Record<string, unknown> = {}) => ({
	id: `C_${body}`,
	body,
	author: { __typename: 'User', login: 'ann' },
	url: `${URL}#${body}`,
	...more,
})
const thread = (id: string, more: Record<string, unknown> = {}) => ({
	id,
	isResolved: false,
	path: 'src/a.ts',
	line: 4,
	diffSide: 'RIGHT',
	comments: { nodes: [comment(id)] },
	...more,
})

interface GitHub {
	view?: Record<string, unknown>
	pr?: Record<string, unknown>
	repository?: Record<string, unknown>
	/** Pages of threads, in order. */
	pages?: unknown[][]
	/** What `git` answers, by the arguments joined; anything else is empty. */
	git?: Record<string, string>
	/** Fails a read of the threads with these words on stderr. */
	refuse?: (query: string, page: number) => string | undefined
}

function github(at: GitHub = {}): RunCommand {
	const pages = at.pages ?? [[]]
	return async (file, args) => {
		if (file === 'git') return { stdout: `${at.git?.[args.join(' ')] ?? ''}\n` }
		if (args[0] === 'pr')
			return {
				stdout: JSON.stringify({
					number: 7,
					url: URL,
					headRefOid: HEAD,
					statusCheckRollup: [],
					reviews: [],
					...at.view,
				}),
			}
		const query = args.find((arg) => arg.startsWith('query=')) ?? ''
		const after = args.find((arg) => arg.startsWith('after='))
		const page = after ? Number(after.slice('after='.length)) : 0
		const refused = at.refuse?.(query, page)
		if (refused) throw Object.assign(new Error('gh failed'), { stderr: refused })
		return {
			stdout: JSON.stringify({
				data: {
					viewer: { login: 'me' },
					repository: {
						viewerPermission: 'WRITE',
						...at.repository,
						pullRequest: {
							state: 'OPEN',
							headRefOid: HEAD,
							baseRefName: 'main',
							mergeStateStatus: 'UNSTABLE',
							...at.pr,
							reviewThreads: {
								pageInfo: {
									hasNextPage: page + 1 < pages.length,
									endCursor: String(page + 1),
								},
								nodes: pages[page],
							},
						},
					},
				},
			}),
		}
	}
}

const read = async (at: GitHub = {}, number?: number) => {
	const answer = await projectPrReview('/p', github(at), number)
	if (!answer.ok) throw new Error(answer.reason)
	return answer
}

describe('the comments of a pull request', () => {
	it('gives the open threads of every page at their side and line, resolved ones left out', async () => {
		const answer = await read({
			pages: [
				[thread('T_1', { isResolved: true })],
				[
					thread('T_2', { diffSide: 'LEFT' }),
					thread('T_3', { line: null, originalLine: 9, isOutdated: true }),
				],
			],
		})

		expect(
			answer.threads.map(({ id, side, line, outdated }) => ({ id, side, line, outdated })),
		).toEqual([
			{ id: 'T_2', side: 'old', line: 4, outdated: undefined },
			{ id: 'T_3', side: undefined, line: 9, outdated: true },
		])
		expect(answer.threads[0]?.comments).toEqual([{ id: 'C_T_2', author: 'ann', body: 'T_2' }])
		expect(answer.truncated).toBeUndefined()
	})

	it('marks who the repository trusts, the person’s own, and bots', async () => {
		const answer = await read({
			pages: [
				[
					thread('T_1', {
						comments: {
							nodes: [
								comment('member', { authorAssociation: 'MEMBER' }),
								comment('stranger', { authorAssociation: 'NONE' }),
								comment('mine', { viewerDidAuthor: true }),
								comment('bot', { author: { __typename: 'Bot', login: 'ci' } }),
							],
						},
					}),
				],
			],
		})

		expect(answer.threads[0]?.comments.map(({ member, mine }) => [member, mine])).toEqual([
			[true, undefined],
			[undefined, undefined],
			[undefined, true],
			[true, undefined],
		])
	})

	it('gives the words of a review that still stands, not of one its author took back', async () => {
		const review = (id: string, login: string, state: string, body = id) => ({
			id,
			state,
			body,
			author: { login },
		})
		const answer = await read({
			view: {
				reviews: [
					review('R_1', 'ann', 'CHANGES_REQUESTED'),
					review('R_2', 'bo', 'CHANGES_REQUESTED'),
					review('R_3', 'cy', 'COMMENTED'),
					review('R_4', 'ann', 'APPROVED', ''),
					review('R_5', 'di', 'APPROVED'),
				],
			},
		})

		expect(answer.threads.map((entry) => entry.comments[0]?.id)).toEqual(['R_2', 'R_3'])
		expect(answer.threads[0]?.path).toBeUndefined()
	})

	it('keeps what was read when a later page fails, and says why', async () => {
		const answer = await read({
			pages: [[thread('T_1')], []],
			refuse: (_query, page) => (page === 1 ? 'rate limit exceeded' : undefined),
		})
		expect(answer.threads).toHaveLength(1)
		expect(answer.commentsUnread).toBe('rate limit exceeded')
	})

	it('reads them from a server that has no merge queue', async () => {
		const answer = await read({
			pages: [[thread('T_1')]],
			refuse: (query) =>
				query.includes('isMergeQueueEnabled')
					? "Field 'isMergeQueueEnabled' of MergeQueue"
					: undefined,
		})
		expect(answer.threads).toHaveLength(1)
		expect(answer.commentsUnread).toBeUndefined()
	})
})

describe('where a pull request stands', () => {
	it('says what holds a merge back and what the account may do', async () => {
		const answer = await read({
			repository: { autoMergeAllowed: true, squashMergeAllowed: true },
			pr: { mergeStateStatus: 'DIRTY', viewerDidAuthor: true, isInMergeQueue: true },
		})
		expect(answer.standing).toEqual({
			state: 'open',
			draft: false,
			head: HEAD,
			base: 'main',
			conflicting: true,
			mine: true,
			canMerge: true,
			queue: 'queued',
		})
	})

	it.each([
		[{ repository: { autoMergeAllowed: false } }, /turned off/],
		[{ pr: { isDraft: true } }, /ready/],
		[{ pr: { mergeStateStatus: 'CLEAN' } }, /merged now/],
		[{ pr: { mergeStateStatus: 'UNSTABLE' } }, /merged now/],
		[{ pr: { mergeStateStatus: 'HAS_HOOKS' } }, /merged now/],
	])('says why merging when ready cannot be turned on: %j', async (at, why) => {
		expect((await read(at)).standing?.autoMergeRefused).toMatch(why)
	})

	it('offers no merge to an account that only reads', async () => {
		const answer = await read({ repository: { viewerPermission: 'READ' } })
		expect(answer.standing?.canMerge).toBeUndefined()
	})

	it('names the pull request, the folder asked about, and whether another branch is here', async () => {
		const git = {
			'rev-parse --show-prefix': 'packages/a/',
			'rev-parse HEAD': 'c'.repeat(40),
			'symbolic-ref --short HEAD': 'other',
		}
		const rollup = [
			{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' },
			{ name: 'lint', status: 'IN_PROGRESS' },
		]
		const view = { headRefName: 'feat/x', statusCheckRollup: rollup }

		const answer = await read({ git, view }, 7)

		expect(answer).toMatchObject({
			number: 7,
			url: URL,
			prefix: 'packages/a/',
			elsewhere: true,
			outdated: true,
			failing: [{ name: 'test' }],
			running: 1,
		})
		const here = await read({ git: { 'rev-parse HEAD': HEAD }, view })
		expect(here.outdated).toBeUndefined()
		expect(here.elsewhere).toBeUndefined()
		expect(here.prefix).toBeUndefined()
	})

	it('answers with a reason when GitHub cannot be asked', async () => {
		const run: RunCommand = async () => {
			throw Object.assign(new Error('no gh'), { code: 'ENOENT' })
		}
		await expect(projectPrReview('/p', run)).resolves.toMatchObject({
			ok: false,
			reason: expect.stringContaining('gh'),
		})
	})
})
