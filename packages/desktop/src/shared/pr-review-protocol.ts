/**
 * What the Namzu host says of a pull request's failing checks and review comments, read before
 * anything trusts it. The words in it were written by other people and programs. The desktop half
 * of `packages/cli/src/commands/desktop-host-pr.ts`.
 */

export const PR_REVIEW_METHOD = 'namzu/project/pr-review'
export const PR_ACTION_METHOD = 'namzu/project/pr-action'
/** The host asks GitHub a few things before and while it acts, each with its own limit. */
export const PR_ACTION_TIMEOUT_MS = 150_000
/** Two questions to GitHub, each with its own limit in the host. */
export const PR_REVIEW_TIMEOUT_MS = 60_000

export interface FailingCheckView {
	name: string
	workflow?: string
	url?: string
}

export interface ReviewThreadView {
	/** Named by a reply and a resolve; absent for a review's summary. */
	id?: string
	/** `old` when its line is on the side the pull request removed it from. */
	side?: 'old'
	/** Absent for words about the pull request as a whole. */
	path?: string
	line?: number
	/** The lines it was written on have changed since. */
	outdated?: true
	url?: string
	/** `member`: written by someone the repository trusts or a bot. `mine`: by the signed-in account. */
	comments: { id?: string; author: string; body: string; member?: true; mine?: true }[]
}

/** Where the pull request stands and what this account may do with it. */
export interface PrStandingView {
	state: 'open' | 'merged' | 'closed'
	draft: boolean
	head: string
	base: string
	conflicting?: true
	behind?: true
	blocked?: true
	mine?: true
	canMerge?: true
	queue?: 'available' | 'queued'
	autoMerge?: true
	autoMergeRefused?: string
}

export type PrVerdict = 'approve' | 'request_changes' | 'comment'

/** One press on a pull request. `number`, `head` and `base` are what the person was shown. */
export type PrActionRequest = { number: number; url?: string } & (
	| { action: 'ready' | 'draft' | 'auto-merge-off' | 'dequeue' }
	| { action: 'merge' | 'auto-merge' | 'enqueue'; head: string; base: string }
	| { action: 'reply'; threadId: string; body: string }
	| { action: 'resolve' | 'unresolve'; threadId: string }
	| { action: 'review'; head: string; verdict: PrVerdict; body: string }
)

export type PrActionResult = { ok: true } | { ok: false; reason: string }

export type PrReviewView =
	| {
			ok: true
			number: number
			url: string
			/** Asked by number while another branch is checked out. */
			elsewhere?: true
			/** The folder asked about, inside its repository; the threads' paths are the repository's. */
			prefix?: string
			conflicting?: true
			/** The checks ran on another commit than the one checked out. */
			outdated?: true
			failing: FailingCheckView[]
			running: number
			threads: ReviewThreadView[]
			truncated?: true
			/** The comments on lines could not be read; why. */
			commentsUnread?: string
			standing?: PrStandingView
	  }
	| { ok: false; reason: string }

const MAX_ITEMS = 500
const BODY_MAX = 4_000

/** Control characters other than a line break and a tab are dropped. */
const said = (value: unknown, maximum: number): string =>
	typeof value === 'string'
		? value
				.slice(0, maximum)
				.replace(/\r\n?/g, '\n')
				// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
				.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
		: ''
/** One line of the same: a name or a path cannot start a line of its own. */
const line = (value: unknown, maximum: number): string => said(value, maximum).replace(/\s+/g, ' ')
const link = (value: unknown): string | undefined =>
	typeof value === 'string' && value.length <= 2_048 && /^https:\/\/[^\s]+$/.test(value)
		? value
		: undefined
const items = (value: unknown): Record<string, unknown>[] | null =>
	Array.isArray(value) &&
	value.length <= MAX_ITEMS &&
	value.every((item) => item && typeof item === 'object')
		? (value as Record<string, unknown>[])
		: null

const id = (value: unknown): string | undefined =>
	typeof value === 'string' && /^[A-Za-z0-9_=-]{1,200}$/.test(value) ? value : undefined
const sha = (value: unknown): string | undefined =>
	typeof value === 'string' && /^[0-9a-f]{40,64}$/.test(value) ? value : undefined

function readStanding(value: unknown): PrStandingView | undefined {
	const raw = value as Record<string, unknown> | null
	if (!raw || typeof raw !== 'object') return undefined
	const head = sha(raw.head)
	if (!head || (raw.state !== 'open' && raw.state !== 'merged' && raw.state !== 'closed'))
		return undefined
	const refused = line(raw.autoMergeRefused, 300)
	const flag = <K extends string>(key: K) =>
		(raw[key] === true ? { [key]: true } : {}) as { [name in K]?: true }
	return {
		state: raw.state,
		draft: raw.draft === true,
		head,
		base: line(raw.base, 255),
		...flag('conflicting'),
		...flag('behind'),
		...flag('blocked'),
		...flag('mine'),
		...flag('canMerge'),
		...(raw.queue === 'available' || raw.queue === 'queued' ? { queue: raw.queue } : {}),
		...flag('autoMerge'),
		...(refused ? { autoMergeRefused: refused } : {}),
	}
}

/** What the window asked to have done, or nothing when it is not one of these. */
export function readPrAction(value: unknown): PrActionRequest | null {
	const request = readPrActionFields(value)
	const url = (value as { url?: unknown } | null)?.url
	return request && typeof url === 'string' && url && url.length <= 2_048
		? { ...request, url }
		: request
}

function readPrActionFields(value: unknown): PrActionRequest | null {
	const raw = value as Record<string, unknown> | null
	if (!raw || typeof raw !== 'object' || !Number.isSafeInteger(raw.number)) return null
	const number = raw.number as number
	const head = sha(raw.head)
	const threadId = id(raw.threadId)
	const body =
		typeof raw.body === 'string' && raw.body.length <= 65_000 ? raw.body.trim() : undefined
	switch (raw.action) {
		case 'ready':
		case 'draft':
		case 'auto-merge-off':
		case 'dequeue':
			return { number, action: raw.action }
		case 'merge':
		case 'auto-merge':
		case 'enqueue':
			return head && typeof raw.base === 'string' && raw.base && raw.base.length <= 255
				? { number, action: raw.action, head, base: raw.base }
				: null
		case 'reply':
			return threadId && body ? { number, action: 'reply', threadId, body } : null
		case 'resolve':
		case 'unresolve':
			return threadId ? { number, action: raw.action, threadId } : null
		case 'review': {
			const verdict = raw.verdict
			if (verdict !== 'approve' && verdict !== 'request_changes' && verdict !== 'comment')
				return null
			if (!head || body === undefined || (!body && verdict !== 'approve')) return null
			return { number, action: 'review', head, verdict, body }
		}
		default:
			return null
	}
}

export function readPrActionResult(value: unknown): PrActionResult | null {
	const raw = value as Record<string, unknown> | null
	if (!raw || typeof raw !== 'object') return null
	if (raw.ok === true) return { ok: true }
	const reason = said(raw.reason, 1_000)
	return raw.ok === false && reason ? { ok: false, reason } : null
}

export function readPrReview(value: unknown): PrReviewView | null {
	const raw = value as Record<string, unknown> | null
	if (!raw || typeof raw !== 'object') return null
	if (raw.ok === false) {
		const reason = said(raw.reason, 1_000)
		return reason ? { ok: false, reason } : null
	}
	const url = link(raw.url)
	const failing = items(raw.failing)
	const threads = items(raw.threads)
	if (
		raw.ok !== true ||
		!Number.isSafeInteger(raw.number) ||
		!url ||
		!failing ||
		!threads ||
		!Number.isSafeInteger(raw.running)
	)
		return null
	const commentsUnread = said(raw.commentsUnread, 1_000)
	return {
		ok: true,
		number: raw.number as number,
		url,
		...(raw.elsewhere === true ? { elsewhere: true as const } : {}),
		...(typeof raw.prefix === 'string' && raw.prefix && raw.prefix.length <= 1_024
			? { prefix: raw.prefix }
			: {}),
		...(raw.conflicting === true ? { conflicting: true as const } : {}),
		...(raw.outdated === true ? { outdated: true as const } : {}),
		failing: failing.map((check) => {
			const workflow = line(check.workflow, 200)
			const at = link(check.url)
			return {
				name: line(check.name, 200) || 'Unnamed check',
				...(workflow ? { workflow } : {}),
				...(at ? { url: at } : {}),
			}
		}),
		running: raw.running as number,
		threads: threads.flatMap((thread) => {
			const comments = (items(thread.comments) ?? []).map((comment) => ({
				...(id(comment.id) ? { id: id(comment.id) } : {}),
				author: line(comment.author, 100),
				body: said(comment.body, BODY_MAX),
				...(comment.member === true ? { member: true as const } : {}),
				...(comment.mine === true ? { mine: true as const } : {}),
			}))
			if (comments.length === 0) return []
			const path = line(thread.path, 1_024)
			const at = link(thread.url)
			const threadId = id(thread.id)
			return [
				{
					...(threadId ? { id: threadId } : {}),
					...(thread.side === 'old' ? { side: 'old' as const } : {}),
					...(path ? { path } : {}),
					...(Number.isSafeInteger(thread.line) ? { line: thread.line as number } : {}),
					...(thread.outdated === true ? { outdated: true as const } : {}),
					...(at ? { url: at } : {}),
					comments,
				},
			]
		}),
		...(raw.truncated === true ? { truncated: true as const } : {}),
		...(commentsUnread ? { commentsUnread } : {}),
		...(readStanding(raw.standing) ? { standing: readStanding(raw.standing) } : {}),
	}
}
