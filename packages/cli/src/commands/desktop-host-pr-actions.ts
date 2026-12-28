/**
 * What changes a pull request from Desktop: mark it ready or a draft, merge it, answer and resolve a
 * review thread, submit a review. Each runs because the person pressed it, on the pull request the
 * panel showed; the host asks GitHub again first and refuses when that is no longer the one. `gh`
 * holds the sign-in and does the work, and its own words come back when it refuses.
 */
import { type RunCommand, runCommand } from '../tui/pr-status.js'
import { GITHUB_ID, prAddress, projectPrReview, reasonFor } from './desktop-host-pr.js'

export const PR_ACTION_METHOD = 'namzu/project/pr-action'

/** A merge waits for GitHub to do it. */
const ACTION_TIMEOUT_MS = 30_000
const REPLY_MAX = 65_000
const CHANGED = 'The pull request has new changes. Look at them, then merge.'

export type PrVerdict = 'approve' | 'request_changes' | 'comment'

export type PrActionRequest = { readonly number: number; readonly url?: string } & (
	| { readonly action: 'ready' | 'draft' | 'auto-merge-off' | 'dequeue' }
	/** `head` and `base` are what the person was shown; either one moved is refused. */
	| {
			readonly action: 'merge' | 'auto-merge' | 'enqueue'
			readonly head: string
			readonly base: string
	  }
	| {
			readonly action: 'reply'
			readonly threadId: string
			readonly body: string
	  }
	| { readonly action: 'resolve' | 'unresolve'; readonly threadId: string }
	| {
			readonly action: 'review'
			readonly head: string
			readonly verdict: PrVerdict
			readonly body: string
	  }
)

export type PrActionResult = { ok: true } | { ok: false; reason: string }

const SHA = /^[0-9a-f]{40,64}$/u

/** The request as the host takes it, or undefined when it is not one. */
export function readPrAction(params: Record<string, unknown>): PrActionRequest | undefined {
	const request = readPrActionFields(params)
	const { url } = params
	return request && typeof url === 'string' && url && url.length <= 2_048
		? { ...request, url }
		: request
}

function readPrActionFields(params: Record<string, unknown>): PrActionRequest | undefined {
	const { action, number, head, base, threadId, body, verdict } = params
	if (!Number.isSafeInteger(number) || (number as number) <= 0) return undefined
	const at = number as number
	const words = typeof body === 'string' && body.length <= REPLY_MAX ? body.trim() : undefined
	const thread = typeof threadId === 'string' && GITHUB_ID.test(threadId) ? threadId : undefined
	const commit = typeof head === 'string' && SHA.test(head) ? head : undefined
	const into = typeof base === 'string' && base && base.length <= 255 ? base : undefined
	switch (action) {
		case 'ready':
		case 'draft':
		case 'auto-merge-off':
		case 'dequeue':
			return { number: at, action }
		case 'merge':
		case 'auto-merge':
		case 'enqueue':
			return commit && into ? { number: at, action, head: commit, base: into } : undefined
		case 'reply':
			return thread && words ? { number: at, action, threadId: thread, body: words } : undefined
		case 'resolve':
		case 'unresolve':
			return thread ? { number: at, action, threadId: thread } : undefined
		case 'review':
			if (verdict !== 'approve' && verdict !== 'request_changes' && verdict !== 'comment')
				return undefined
			// Only an approval may say nothing.
			if (!commit || words === undefined || (!words && verdict !== 'approve')) return undefined
			return { number: at, action, head: commit, verdict, body: words }
		default:
			return undefined
	}
}

const REPLY =
	'mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){clientMutationId}}'
const RESOLVE =
	'mutation($thread:ID!){resolveReviewThread(input:{threadId:$thread}){clientMutationId}}'
const UNRESOLVE =
	'mutation($thread:ID!){unresolveReviewThread(input:{threadId:$thread}){clientMutationId}}'
const DEQUEUE = 'mutation($id:ID!){dequeuePullRequest(input:{id:$id}){clientMutationId}}'

export async function projectPrAction(
	cwd: string,
	request: PrActionRequest,
	run: RunCommand = runCommand,
): Promise<PrActionResult> {
	const gh = async (args: readonly string[]) =>
		(await run('gh', args, { cwd, timeoutMs: ACTION_TIMEOUT_MS })).stdout
	const refused = (reason: string): PrActionResult => ({ ok: false, reason })
	try {
		const view = JSON.parse(await gh(['pr', 'view', '--json', 'number,url,id,headRefOid'])) as {
			number?: unknown
			url?: unknown
			id?: unknown
			headRefOid?: unknown
		}
		const url = typeof view.url === 'string' ? view.url : ''
		const address = prAddress(url)
		// Another repository has its own pull request under the same number.
		if (view.number !== request.number || !address || (request.url && request.url !== url))
			return refused(
				'The branch changed and this is no longer its pull request. Close this and open it again.',
			)
		const graphql = (query: string, fields: readonly string[]) =>
			gh([
				'api',
				'graphql',
				'--hostname',
				address.host,
				'-f',
				`query=${query}`,
				// `-f` sends text as it is; `-F` would read a value that begins with "@" from a file.
				...fields.flatMap((field) => ['-f', field]),
			])
		switch (request.action) {
			case 'ready':
				await gh(['pr', 'ready', url])
				break
			case 'draft':
				await gh(['pr', 'ready', url, '--undo'])
				break
			case 'merge':
			case 'auto-merge':
			case 'enqueue': {
				if (view.headRefOid !== request.head) return refused(CHANGED)
				const read = await projectPrReview(cwd, run)
				if (!read.ok) return refused(read.reason)
				const standing = read.standing
				if (!standing)
					return refused(
						read.commentsUnread ?? 'The pull request could not be read, so nothing was merged.',
					)
				if (
					standing.head !== request.head ||
					standing.base !== request.base ||
					standing.state !== 'open'
				)
					return refused(CHANGED)
				if (request.action === 'merge') {
					if (standing.conflicting) return refused('Fix the merge conflicts first.')
					if (standing.behind)
						return refused(
							`The branch is behind ${standing.base}. Bring it up to date, then merge.`,
						)
					if (standing.blocked)
						return refused(
							'A rule on GitHub holds this merge back. Check what the pull request still needs.',
						)
				}
				if (request.action === 'auto-merge' && standing.autoMergeRefused)
					return refused(standing.autoMergeRefused)
				await gh([
					'pr',
					'merge',
					url,
					...(request.action === 'enqueue'
						? ['--auto']
						: request.action === 'auto-merge'
							? ['--auto', '--squash']
							: [await mergeFlag(graphql, address)]),
					'--match-head-commit',
					request.head,
				])
				break
			}
			case 'auto-merge-off':
				await gh(['pr', 'merge', url, '--disable-auto'])
				break
			case 'dequeue':
				if (typeof view.id !== 'string' || !GITHUB_ID.test(view.id))
					return refused('GitHub sent no pull request.')
				await graphql(DEQUEUE, [`id=${view.id}`])
				break
			case 'reply':
				await graphql(REPLY, [`thread=${request.threadId}`, `body=${request.body}`])
				break
			case 'resolve':
				await graphql(RESOLVE, [`thread=${request.threadId}`])
				break
			case 'unresolve':
				await graphql(UNRESOLVE, [`thread=${request.threadId}`])
				break
			case 'review':
				if (view.headRefOid !== request.head)
					return refused('The pull request changed. Your review was not sent.')
				await gh([
					'api',
					`repos/${address.owner}/${address.name}/pulls/${request.number}/reviews`,
					'--hostname',
					address.host,
					'-f',
					`event=${request.verdict.toUpperCase()}`,
					'-f',
					`commit_id=${request.head}`,
					...(request.body ? ['-f', `body=${request.body}`] : []),
				])
				break
		}
		return { ok: true }
	} catch (error) {
		return refused(reasonFor(error))
	}
}

/** Squash, unless the repository does not allow it; then the way it merges by default. */
async function mergeFlag(
	graphql: (query: string, fields: readonly string[]) => Promise<string>,
	address: { owner: string; name: string },
): Promise<'--squash' | '--merge' | '--rebase'> {
	const answer = JSON.parse(
		await graphql(
			'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){squashMergeAllowed viewerDefaultMergeMethod}}',
			[`owner=${address.owner}`, `name=${address.name}`],
		),
	) as {
		data?: {
			repository?: {
				squashMergeAllowed?: unknown
				viewerDefaultMergeMethod?: unknown
			}
		}
	}
	const repository = answer.data?.repository
	if (repository?.squashMergeAllowed !== false) return '--squash'
	return repository.viewerDefaultMergeMethod === 'REBASE' ? '--rebase' : '--merge'
}
