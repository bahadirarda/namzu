/**
 * What the Namzu host says of a pull request's failing checks and review comments, read before
 * anything trusts it. The words in it were written by other people and programs. The desktop half
 * of `packages/cli/src/commands/desktop-host-pr.ts`.
 */

export const PR_REVIEW_METHOD = 'namzu/project/pr-review'
/** Two questions to GitHub, each with its own limit in the host. */
export const PR_REVIEW_TIMEOUT_MS = 60_000

export interface FailingCheckView {
	name: string
	workflow?: string
	url?: string
}

export interface ReviewThreadView {
	/** Absent for words about the pull request as a whole. */
	path?: string
	line?: number
	/** The lines it was written on have changed since. */
	outdated?: true
	url?: string
	comments: { author: string; body: string }[]
}

export type PrReviewView =
	| {
			ok: true
			number: number
			url: string
			conflicting?: true
			/** The checks ran on another commit than the one checked out. */
			outdated?: true
			failing: FailingCheckView[]
			running: number
			threads: ReviewThreadView[]
			truncated?: true
			/** The comments on lines could not be read; why. */
			commentsUnread?: string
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
				author: line(comment.author, 100),
				body: said(comment.body, BODY_MAX),
			}))
			if (comments.length === 0) return []
			const path = line(thread.path, 1_024)
			const at = link(thread.url)
			return [
				{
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
	}
}
