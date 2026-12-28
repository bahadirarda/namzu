import {
	PR_COMMAND_TIMEOUT_MS,
	type PrInfo,
	ROLLUP_PAGE,
	type RunCommand,
	checkVerdict,
	classifyFailure,
	lookupPr,
	readBranch,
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
const COMMENTS_PAGE = 100

export interface FailingCheck {
	name: string
	workflow?: string
	url?: string
}

export interface ReviewComment {
	/** What GitHub calls it: the same after it is edited. */
	id?: string
	author: string
	body: string
	/** Written by someone the repository trusts (owner, member, collaborator) or by a bot. */
	member?: true
	/** Written by the signed-in account. */
	mine?: true
}

/** A review thread on a line, or a review's own words about the whole pull request. */
export interface ReviewThread {
	/** The thread's own id, which a reply and a resolve name. Absent for a review's summary. */
	id?: string
	/** The side of the comparison its line is on; the new side when GitHub does not say. */
	side?: 'old'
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
			/** Asked by number while another branch is checked out. */
			elsewhere?: true
			/** The folder asked about, inside its repository; the threads' paths are the repository's. */
			prefix?: string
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
			/** Where the pull request stands and what this account may do with it, when GitHub said. */
			standing?: PrStanding
	  }
	| { ok: false; reason: string }

/** What decides which actions the pull request offers. Read with the comments, in the same call. */
export interface PrStanding {
	state: 'open' | 'merged' | 'closed'
	draft: boolean
	/** The commit a merge or a review is for: one that moved since is refused. */
	head: string
	base: string
	conflicting?: true
	behind?: true
	/** A rule of the repository holds the merge back. */
	blocked?: true
	/** The signed-in account wrote it, so it cannot approve or ask for changes. */
	mine?: true
	/** The signed-in account may merge. */
	canMerge?: true
	/** The repository merges through a queue: waiting to be put in it, or already there. */
	queue?: 'available' | 'queued'
	autoMerge?: true
	/** Why "merge when ready" cannot be turned on. */
	autoMergeRefused?: string
}

/** The merge queue's fields, which an older GitHub server does not know. */
const QUEUE_FIELDS = 'isInMergeQueue isMergeQueueEnabled '
const threadsQuery = (queue: boolean) =>
	`query($owner:String!,$name:String!,$number:Int!,$after:String){viewer{login} repository(owner:$owner,name:$name){viewerPermission squashMergeAllowed autoMergeAllowed viewerDefaultMergeMethod pullRequest(number:$number){state isDraft headRefOid baseRefName mergeable mergeStateStatus viewerDidAuthor viewerCanEnableAutoMerge ${queue ? QUEUE_FIELDS : ''}autoMergeRequest{enabledAt} reviews(last:100){nodes{id author{__typename}}} reviewThreads(first:${THREADS_PAGE},after:$after){pageInfo{hasNextPage endCursor} nodes{id isResolved isOutdated path line originalLine diffSide comments(first:${COMMENTS_PAGE}){pageInfo{hasNextPage} nodes{id authorAssociation viewerDidAuthor author{__typename login} body url}}}}}}}`

/** What GitHub calls a thread or a pull request: the only thing an action may name one by. */
export const GITHUB_ID = /^[A-Za-z0-9_=-]{1,200}$/u

const text = (value: unknown, maximum: number): string =>
	typeof value === 'string' ? value.slice(0, maximum) : ''
const link = (value: unknown): string | undefined =>
	typeof value === 'string' && /^https:\/\/[^\s]+$/u.test(value) && value.length <= 2_048
		? value
		: undefined
const authorOf = (value: unknown): string =>
	text((value as { login?: unknown } | null)?.login, 100) || 'someone'
/** Who wrote it, as far as a watch needs it: someone the repository trusts, or the account itself. */
function standingOfAuthor(comment: Record<string, unknown>, mine: boolean) {
	const bot = (comment.author as { __typename?: unknown } | null)?.__typename === 'Bot'
	const member = /^(OWNER|MEMBER|COLLABORATOR)$/u.test(String(comment.authorAssociation ?? ''))
	return {
		...(member || bot ? { member: true as const } : {}),
		...(mine ? { mine: true as const } : {}),
	}
}
const list = (value: unknown): Record<string, unknown>[] =>
	Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []

export function reasonFor(error: unknown): string {
	const failure = classifyFailure(error)
	if (failure === 'missing')
		return 'Install the GitHub command line tool (gh) to read the pull request here.'
	if (failure === 'signed-out') return 'Run “gh auth login” in a terminal, then try again.'
	if (failure === 'no-pr') return 'This branch has no pull request any more.'
	const said = String((error as { stderr?: unknown } | null)?.stderr ?? '').trim()
	return said ? said.slice(-600) : 'GitHub did not answer in time. Try again.'
}

/** The words of reviews that still stand: an approval or a dismissal takes a request back. */
const namedBy = (id: unknown) => (typeof id === 'string' && GITHUB_ID.test(id) ? { id } : {})

function reviewSummaries(
	reviews: unknown,
	viewer: string | undefined,
	/** The reviews a bot wrote: `gh pr view` does not say what kind of account an author is. */
	bots: ReadonlySet<string>,
): ReviewThread[] {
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
		return withdrawn
			? []
			: [
					{
						comments: [
							{
								...namedBy(review.id),
								author,
								body,
								...standingOfAuthor(review, author === viewer),
								...(bots.has(String(review.id)) ? { member: true as const } : {}),
							},
						],
					},
				]
	})
}

/** The pull request's own address names its repository, which for a fork is not this one. */
export function prAddress(url: string): { host: string; owner: string; name: string } | undefined {
	const address = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)/u.exec(url)
	return address
		? {
				host: address[1] as string,
				owner: address[2] as string,
				name: address[3] as string,
			}
		: undefined
}

function standingOf(repository: Record<string, unknown>): PrStanding | undefined {
	const pr = repository.pullRequest as Record<string, unknown> | null | undefined
	if (!pr || typeof pr.headRefOid !== 'string' || typeof pr.state !== 'string') return undefined
	const state = pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : 'open'
	const canMerge = /^(ADMIN|MAINTAIN|WRITE)$/u.test(String(repository.viewerPermission ?? ''))
	const autoMerge = Boolean(pr.autoMergeRequest)
	const blocked = pr.mergeStateStatus === 'BLOCKED'
	const conflicting = pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY'
	const refused = autoMerge
		? undefined
		: repository.autoMergeAllowed === false
			? 'This repository has auto-merge turned off.'
			: repository.squashMergeAllowed === false
				? 'Auto-merge squashes, and this repository does not allow that.'
				: pr.isDraft === true
					? 'Mark it ready first.'
					: // GitHub merges at once in any of these, so `gh pr merge --auto` would not wait.
						['CLEAN', 'UNSTABLE', 'HAS_HOOKS'].includes(String(pr.mergeStateStatus))
						? 'It can be merged now.'
						: pr.viewerCanEnableAutoMerge === false
							? 'This account cannot turn on auto-merge here.'
							: undefined
	return {
		state,
		draft: pr.isDraft === true,
		head: pr.headRefOid,
		base: text(pr.baseRefName, 255),
		...(conflicting ? { conflicting: true as const } : {}),
		...(pr.mergeStateStatus === 'BEHIND' ? { behind: true as const } : {}),
		...(blocked ? { blocked: true as const } : {}),
		...(pr.viewerDidAuthor === true ? { mine: true as const } : {}),
		...(canMerge ? { canMerge: true as const } : {}),
		...(pr.isInMergeQueue === true
			? { queue: 'queued' as const }
			: pr.isMergeQueueEnabled === true
				? { queue: 'available' as const }
				: {}),
		...(autoMerge ? { autoMerge: true as const } : {}),
		...(refused ? { autoMergeRefused: refused } : {}),
	}
}

async function reviewThreads(
	run: RunCommand,
	cwd: string,
	url: string,
): Promise<{
	threads: ReviewThread[]
	truncated: boolean
	unread?: unknown
	standing?: PrStanding
	viewer?: string
	bots: ReadonlySet<string>
}> {
	const address = prAddress(url)
	if (!address) throw new Error('The pull request has no address to read comments from.')
	const { host, owner, name } = address
	const number = /\/pull\/(\d+)/u.exec(url)?.[1] as string
	let queue = true
	let standing: PrStanding | undefined
	let viewer: string | undefined
	const bots = new Set<string>()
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
				host,
				'-f',
				`query=${threadsQuery(queue)}`,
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
		const answer = (
			JSON.parse(stdout) as {
				data?: {
					viewer?: { login?: unknown }
					repository?: Record<string, unknown> & {
						pullRequest?: {
							reviews?: { nodes?: unknown }
							reviewThreads?: {
								nodes?: unknown
								pageInfo?: { hasNextPage?: unknown; endCursor?: unknown }
							}
						}
					}
				}
			}
		).data
		if (typeof answer?.viewer?.login === 'string') viewer = answer.viewer.login
		const repository = answer?.repository
		const found = repository?.pullRequest?.reviewThreads
		if (!repository || !found) throw new Error('GitHub sent no review comments.')
		standing = standingOf(repository)
		for (const review of list(repository.pullRequest?.reviews?.nodes))
			if ((review.author as { __typename?: unknown } | null)?.__typename === 'Bot')
				bots.add(String(review.id))
		return found
	}
	for (let page = 0; page < THREADS_PAGES; page += 1) {
		let found: Awaited<ReturnType<typeof readPage>>
		try {
			found = await readPage().catch((error: unknown) => {
				const said = String((error as { stderr?: unknown } | null)?.stderr ?? '')
				if (!queue || !/MergeQueue/u.test(said)) throw error
				queue = false
				return readPage()
			})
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
			...namedBy(comment.id),
			author: authorOf(comment.author),
			body: text(comment.body, BODY_MAX),
			...standingOfAuthor(comment, comment.viewerDidAuthor === true),
		}))
		if (comments.length === 0) return []
		const line = typeof node.line === 'number' ? node.line : node.originalLine
		const at = link(said[0]?.url)
		return [
			{
				...(typeof node.id === 'string' && GITHUB_ID.test(node.id) ? { id: node.id } : {}),
				...(node.diffSide === 'LEFT' ? { side: 'old' as const } : {}),
				path: text(node.path, 1_024),
				...(typeof line === 'number' ? { line } : {}),
				...(node.isOutdated === true ? { outdated: true as const } : {}),
				...(at ? { url: at } : {}),
				comments,
			},
		]
	})
	return {
		threads,
		truncated,
		...(unread ? { unread } : {}),
		...(standing ? { standing } : {}),
		...(viewer ? { viewer } : {}),
		bots,
	}
}

/**
 * The failing checks of the branch's pull request by name, the review comments not resolved, and
 * where it stands. Read only: what changes the pull request is in `desktop-host-pr-actions.ts`.
 */
export async function projectPrReview(
	cwd: string,
	run: RunCommand = runCommand,
	/** One pull request by its number, whatever is checked out; without it, the branch's own. */
	number?: number,
): Promise<ProjectPrReview> {
	let view: Record<string, unknown>
	try {
		const { stdout } = await run(
			'gh',
			[
				'pr',
				'view',
				...(number === undefined ? [] : [String(number)]),
				'--json',
				`number,url,headRefOid,mergeable,statusCheckRollup,reviews${number === undefined ? '' : ',headRefName'}`,
			],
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
	// Asked for by number, the branch checked out may be another's.
	const elsewhere =
		number !== undefined && (await readBranch(run, cwd)) !== text(view.headRefName, 255)
	let threads: ReviewThread[] = []
	let truncated = rollup.length >= ROLLUP_PAGE
	let commentsUnread: string | undefined
	let standing: PrStanding | undefined
	let viewer: string | undefined
	let bots: ReadonlySet<string> = new Set()
	try {
		const read = await reviewThreads(run, cwd, url)
		standing = read.standing
		viewer = read.viewer
		bots = read.bots
		threads = read.threads
		truncated ||= read.truncated
		if (read.unread) commentsUnread = reasonFor(read.unread)
	} catch (error) {
		commentsUnread = reasonFor(error)
	}
	const prefix = await run('git', ['rev-parse', '--show-prefix'], {
		cwd,
		timeoutMs: PR_COMMAND_TIMEOUT_MS,
	}).then(
		({ stdout }) => stdout.trim(),
		() => '',
	)
	return {
		ok: true,
		number: view.number,
		url,
		...(elsewhere ? { elsewhere: true as const } : {}),
		...(view.mergeable === 'CONFLICTING' ? { conflicting: true as const } : {}),
		// The checks are of one commit: not the one here, or not the one the threads were read at.
		...(rollup.length > 0 &&
		typeof view.headRefOid === 'string' &&
		((head && view.headRefOid !== head) || (standing && standing.head !== view.headRefOid))
			? { outdated: true as const }
			: {}),
		...(prefix ? { prefix } : {}),
		failing,
		running: rollup.filter((check) => checkVerdict(check) === 'pending').length,
		threads: [...reviewSummaries(view.reviews, viewer, bots), ...threads],
		...(truncated ? { truncated: true as const } : {}),
		...(commentsUnread ? { commentsUnread } : {}),
		...(standing ? { standing } : {}),
	}
}
