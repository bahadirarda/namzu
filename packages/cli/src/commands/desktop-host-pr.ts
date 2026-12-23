import {
	PR_COMMAND_TIMEOUT_MS,
	type PrInfo,
	ROLLUP_PAGE,
	type RunCommand,
	checkVerdict,
	classifyFailure,
	lookupPr,
	runCommand,
} from '../tui/pr-status.js'

/** The pull request of the project's branch, as Desktop's footer shows it. */
export type ProjectPrView = Pick<PrInfo, 'number' | 'url' | 'review' | 'checks' | 'conflicting'>

export interface ProjectBranchPr {
	pr: ProjectPrView | null
	/** The branch the lookup read; left out on a detached head or outside a repository. */
	branch?: string
	/** `gh` could not answer this time, so no pull request here means nothing about the branch. */
	unread?: true
	/** A commit is checked out and no branch is. */
	detached?: true
}

/**
 * Reads the branch, and its pull request with checks through `gh`, by the terminal footer's lookup
 * (`lookupPr`). Anything the footer would turn into a hint (`gh` missing or signed out) is silence
 * here: Desktop shows the branch without a pull request.
 */
export async function projectBranchPr(
	cwd: string,
	run: RunCommand = runCommand,
): Promise<ProjectBranchPr> {
	const found = await lookupPr(run, cwd, { checks: true })
	let pr: ProjectPrView | null = null
	if (found.state.kind === 'pr') {
		const { number, url, review, checks, conflicting } = found.state
		pr = {
			number,
			url,
			review,
			...(checks ? { checks } : {}),
			...(conflicting ? { conflicting } : {}),
		}
	}
	const detached =
		!found.branch &&
		(await run('git', ['rev-parse', '-q', '--verify', 'HEAD'], {
			cwd,
			timeoutMs: PR_COMMAND_TIMEOUT_MS,
		}).then(
			({ stdout }) => stdout.trim() !== '',
			() => false,
		))
	return {
		pr,
		...(detached ? { detached: true as const } : {}),
		...(found.branch ? { branch: found.branch } : {}),
		...(found.failed ? { unread: true as const } : {}),
	}
}

/** The pull request alone. */
export async function projectPr(
	cwd: string,
	run: RunCommand = runCommand,
): Promise<ProjectPrView | null> {
	return (await projectBranchPr(cwd, run)).pr
}

export const PR_REVIEW_METHOD = 'namzu/project/pr-review'

/** A person opened the panel and waits: longer than the footer's background look. */
const REVIEW_TIMEOUT_MS = 20_000
const REVIEW_MAX_BYTES = 8 * 1024 * 1024
const BODY_MAX = 4_000
const THREADS_PAGE = 100
/** The most pages of threads read, resolved ones included. */
const THREADS_PAGES = 5
const COMMENTS_PAGE = 20

export interface FailingCheck {
	name: string
	workflow?: string
	url?: string
}

export interface ReviewComment {
	author: string
	body: string
}

/** A review thread on a line, or a review's own words about the whole pull request. */
export interface ReviewThread {
	/** Absent for words about the pull request as a whole. */
	path?: string
	line?: number
	/** The lines it was written on have changed since. */
	outdated?: true
	url?: string
	comments: ReviewComment[]
}

export type ProjectPrReview =
	| {
			ok: true
			number: number
			url: string
			conflicting?: true
			/** The checks ran on another commit than the one checked out. */
			outdated?: true
			failing: FailingCheck[]
			running: number
			threads: ReviewThread[]
			/** Something was left off: GitHub holds more than was read. */
			truncated?: true
			/** Some or all of the comments on lines could not be read; why. */
			commentsUnread?: string
	  }
	| { ok: false; reason: string }

const THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:${THREADS_PAGE},after:$after){pageInfo{hasNextPage endCursor} nodes{isResolved isOutdated path line originalLine comments(first:${COMMENTS_PAGE}){pageInfo{hasNextPage} nodes{author{login} body url}}}}}}}`

const text = (value: unknown, maximum: number): string =>
	typeof value === 'string' ? value.slice(0, maximum) : ''
const link = (value: unknown): string | undefined =>
	typeof value === 'string' && /^https:\/\/[^\s]+$/u.test(value) && value.length <= 2_048
		? value
		: undefined
const authorOf = (value: unknown): string =>
	text((value as { login?: unknown } | null)?.login, 100) || 'someone'
const list = (value: unknown): Record<string, unknown>[] =>
	Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []

function reasonFor(error: unknown): string {
	const failure = classifyFailure(error)
	if (failure === 'missing')
		return 'Install the GitHub command line tool (gh) to read the pull request here.'
	if (failure === 'signed-out') return 'Run “gh auth login” in a terminal, then try again.'
	if (failure === 'no-pr') return 'This branch has no pull request any more.'
	const said = String((error as { stderr?: unknown } | null)?.stderr ?? '').trim()
	return said ? said.slice(-600) : 'GitHub did not answer in time. Try again.'
}

/** The words of reviews that still stand: an approval or a dismissal takes a request back. */
function reviewSummaries(reviews: unknown): ReviewThread[] {
	const entries = list(reviews)
	return entries.flatMap((review, index) => {
		const state = String(review.state ?? '').toUpperCase()
		const body = text(review.body, BODY_MAX).trim()
		if (!body || (state !== 'CHANGES_REQUESTED' && state !== 'COMMENTED')) return []
		const author = authorOf(review.author)
		const withdrawn =
			state === 'CHANGES_REQUESTED' &&
			entries
				.slice(index + 1)
				.some(
					(later) =>
						authorOf(later.author) === author &&
						/^(APPROVED|DISMISSED)$/iu.test(String(later.state ?? '')),
				)
		return withdrawn ? [] : [{ comments: [{ author, body }] }]
	})
}

async function reviewThreads(
	run: RunCommand,
	cwd: string,
	url: string,
): Promise<{ threads: ReviewThread[]; truncated: boolean; unread?: unknown }> {
	// The pull request's own address names its repository, which for a fork is not this one.
	const address = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)/u.exec(url)
	if (!address) throw new Error('The pull request has no address to read comments from.')
	const [, host, owner, name, number] = address as unknown as string[]
	const nodes: Record<string, unknown>[] = []
	let after: string | undefined
	let truncated = false
	let unread: unknown
	// Resolved threads fill pages too, so one page can hold none that still stands.
	const readPage = async () => {
		const { stdout } = await run(
			'gh',
			[
				'api',
				'graphql',
				'--hostname',
				host as string,
				'-f',
				`query=${THREADS_QUERY}`,
				'-f',
				`owner=${owner}`,
				'-f',
				`name=${name}`,
				'-F',
				`number=${number}`,
				...(after ? ['-f', `after=${after}`] : []),
			],
			{ cwd, timeoutMs: REVIEW_TIMEOUT_MS, maxBytes: REVIEW_MAX_BYTES },
		)
		const found = (
			JSON.parse(stdout) as {
				data?: {
					repository?: {
						pullRequest?: {
							reviewThreads?: {
								nodes?: unknown
								pageInfo?: { hasNextPage?: unknown; endCursor?: unknown }
							}
						}
					}
				}
			}
		).data?.repository?.pullRequest?.reviewThreads
		if (!found) throw new Error('GitHub sent no review comments.')
		return found
	}
	for (let page = 0; page < THREADS_PAGES; page += 1) {
		let found: Awaited<ReturnType<typeof readPage>>
		try {
			found = await readPage()
		} catch (error) {
			// What the earlier pages held still stands.
			if (page === 0) throw error
			unread = error
			break
		}
		nodes.push(...list(found.nodes))
		const next = found.pageInfo?.endCursor
		truncated = found.pageInfo?.hasNextPage === true
		if (!truncated || typeof next !== 'string' || !next) break
		after = next
	}
	const threads = nodes.flatMap((node) => {
		if (node.isResolved === true) return []
		const held = node.comments as { nodes?: unknown; pageInfo?: { hasNextPage?: unknown } } | null
		if (held?.pageInfo?.hasNextPage === true) truncated = true
		const said = list(held?.nodes)
		const comments = said.map((comment) => ({
			author: authorOf(comment.author),
			body: text(comment.body, BODY_MAX),
		}))
		if (comments.length === 0) return []
		const line = typeof node.line === 'number' ? node.line : node.originalLine
		const at = link(said[0]?.url)
		return [
			{
				path: text(node.path, 1_024),
				...(typeof line === 'number' ? { line } : {}),
				...(node.isOutdated === true ? { outdated: true as const } : {}),
				...(at ? { url: at } : {}),
				comments,
			},
		]
	})
	return { threads, truncated, ...(unread ? { unread } : {}) }
}

/**
 * The failing checks of the branch's pull request by name, and the review comments not resolved.
 * Read when the person opens the panel; nothing is written to GitHub.
 */
export async function projectPrReview(
	cwd: string,
	run: RunCommand = runCommand,
): Promise<ProjectPrReview> {
	let view: Record<string, unknown>
	try {
		const { stdout } = await run(
			'gh',
			['pr', 'view', '--json', 'number,url,headRefOid,mergeable,statusCheckRollup,reviews'],
			{ cwd, timeoutMs: REVIEW_TIMEOUT_MS, maxBytes: REVIEW_MAX_BYTES },
		)
		view = JSON.parse(stdout) as Record<string, unknown>
	} catch (error) {
		return { ok: false, reason: reasonFor(error) }
	}
	const url = link(view.url)
	if (typeof view.number !== 'number' || !url)
		return { ok: false, reason: 'GitHub sent no pull request.' }
	const rollup = list(view.statusCheckRollup)
	const failing = rollup
		.filter((check) => checkVerdict(check) === 'failing')
		.map((check) => {
			const workflow = text(check.workflowName, 200)
			const at = link(check.detailsUrl) ?? link(check.targetUrl)
			return {
				name: text(check.name, 200) || text(check.context, 200) || 'Unnamed check',
				...(workflow ? { workflow } : {}),
				...(at ? { url: at } : {}),
			}
		})
	const head = await run('git', ['rev-parse', 'HEAD'], {
		cwd,
		timeoutMs: PR_COMMAND_TIMEOUT_MS,
	}).then(
		({ stdout }) => stdout.trim(),
		() => '',
	)
	let threads: ReviewThread[] = []
	let truncated = rollup.length >= ROLLUP_PAGE
	let commentsUnread: string | undefined
	try {
		const read = await reviewThreads(run, cwd, url)
		threads = read.threads
		truncated ||= read.truncated
		if (read.unread) commentsUnread = reasonFor(read.unread)
	} catch (error) {
		commentsUnread = reasonFor(error)
	}
	return {
		ok: true,
		number: view.number,
		url,
		...(view.mergeable === 'CONFLICTING' ? { conflicting: true as const } : {}),
		...(rollup.length > 0 && head && typeof view.headRefOid === 'string' && view.headRefOid !== head
			? { outdated: true as const }
			: {}),
		failing,
		running: rollup.filter((check) => checkVerdict(check) === 'pending').length,
		threads: [...reviewSummaries(view.reviews), ...threads],
		...(truncated ? { truncated: true as const } : {}),
		...(commentsUnread ? { commentsUnread } : {}),
	}
}
