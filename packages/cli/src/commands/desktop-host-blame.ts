/**
 * Who changed each line of one project file last, for the Desktop Files pane. Read-only. Git runs
 * through the hardened runner of desktop-host-header (no shell, no fsmonitor hook, no optional
 * locks), with no textconv filter, under a time and an output cap, and only on a file inside the
 * folder that git already tracks.
 */
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { confineChangePath } from './desktop-host-changes.js'
import { type GitRunBytes, runGitBytes } from './desktop-host-header.js'

export const BLAME_METHOD = 'namzu/project/blame'
export const BLAME_FILE_MAX_BYTES = 2 * 1024 * 1024
export const BLAME_OUTPUT_CAP = 8 * 1024 * 1024
export const BLAME_TIMEOUT_MS = 10_000
const SUMMARY_MAX = 300
const AUTHOR_MAX = 200

export interface BlameCommit {
	/** All zeros for a line that is in no commit yet. */
	commitSha: string
	author: string
	/** Seconds since 1970. */
	authorTime: number
	summary: string
}

export type ProjectBlameReply =
	| {
			type: 'success'
			commits: BlameCommit[]
			/** Runs of lines, in order, each naming its commit by place in `commits`. */
			ranges: { startLine: number; lineCount: number; commitIndex: number }[]
			/** The page of the repository, when its remote is one a browser can show. */
			repositoryWebUrl?: string
	  }
	| { type: 'error'; error: 'not-found' | 'too-large' | 'timeout' }

/** The `--incremental` form: a header per run of lines, a commit's fields only the first time. */
export function parseIncrementalBlame(text: string): {
	commits: BlameCommit[]
	ranges: { startLine: number; lineCount: number; commitIndex: number }[]
} {
	const commits: BlameCommit[] = []
	const known = new Map<string, number>()
	const ranges: { startLine: number; lineCount: number; commitIndex: number }[] = []
	let current: BlameCommit | undefined
	for (const line of text.split('\n')) {
		const header = /^([0-9a-f]{40,64}) \d+ (\d+) (\d+)$/.exec(line)
		if (header) {
			const sha = header[1] as string
			let index = known.get(sha)
			if (index === undefined) {
				index = commits.length
				known.set(sha, index)
				commits.push({ commitSha: sha, author: '', authorTime: 0, summary: '' })
			}
			current = commits[index]
			ranges.push({
				startLine: Number(header[2]),
				lineCount: Number(header[3]),
				commitIndex: index,
			})
			continue
		}
		if (!current) continue
		if (line.startsWith('author ')) current.author = line.slice(7, 7 + AUTHOR_MAX)
		else if (line.startsWith('author-time ')) current.authorTime = Number(line.slice(12)) || 0
		else if (line.startsWith('summary ')) current.summary = line.slice(8, 8 + SUMMARY_MAX)
	}
	ranges.sort((left, right) => left.startLine - right.startLine)
	return { commits, ranges }
}

/**
 * The web page of a github.com remote, without whatever name or token the address carried. Any
 * other host gives none, so no link is made up for it.
 */
export function repositoryWebUrl(remote: string): string | undefined {
	const text = remote.trim()
	const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(text)
	let url: URL
	try {
		url = new URL(scp ? `ssh://${scp[1]}/${scp[2]}` : text)
	} catch {
		return undefined
	}
	if (!['https:', 'ssh:', 'git:'].includes(url.protocol)) return undefined
	const host = url.hostname.toLowerCase()
	if (host !== 'github.com' && !host.endsWith('.github.com')) return undefined
	const path = url.pathname.replace(/\/+$/, '').replace(/\.git$/, '')
	return /^\/[\w.-]+\/[\w.-]+$/.test(path) ? `https://${host}${path}` : undefined
}

const timedOut = (error: unknown) =>
	(error as { killed?: unknown }).killed === true ||
	(error as { signal?: unknown }).signal === 'SIGTERM' ||
	(error as { code?: unknown }).code === 'ETIMEDOUT'

export function createProjectBlame(options: { run?: GitRunBytes } = {}) {
	const run = options.run ?? runGitBytes
	const git = (args: readonly string[], cwd: string, maxBytes: number) =>
		run(['--literal-pathspecs', ...args], cwd, { maxBytes, timeoutMs: BLAME_TIMEOUT_MS })
	const succeeds = async (args: readonly string[], cwd: string) => {
		try {
			await git(args, cwd, 4096)
			return true
		} catch (error) {
			if (timedOut(error)) throw error
			return false
		}
	}

	return async function blame(cwd: string, path: unknown): Promise<ProjectBlameReply> {
		const confined = await confineChangePath(cwd, path)
		const relative = confined.segments.join('/')
		if (!confined.absolute) return { type: 'error', error: 'not-found' }
		try {
			// No repository, a file git does not track, or a repository with no commit: no history.
			if (
				!(await succeeds(['ls-files', '--error-unmatch', '--', relative], cwd)) ||
				!(await succeeds(['rev-parse', '--verify', '-q', 'HEAD'], cwd))
			)
				return { type: 'error', error: 'not-found' }
			const info = await lstat(join(cwd, ...confined.segments))
			if (!info.isFile()) return { type: 'error', error: 'not-found' }
			if (info.size > BLAME_FILE_MAX_BYTES) return { type: 'error', error: 'too-large' }
			const { data, truncated } = await git(
				['blame', '--incremental', '--no-textconv', '--', relative],
				cwd,
				BLAME_OUTPUT_CAP,
			)
			if (truncated) return { type: 'error', error: 'too-large' }
			const read = parseIncrementalBlame(data.toString('utf8'))
			let web: string | undefined
			try {
				const remote = await git(['remote', 'get-url', 'origin'], cwd, 4096)
				web = repositoryWebUrl(remote.data.toString('utf8'))
			} catch {
				// No remote, so nothing to link to.
			}
			return { type: 'success', ...read, ...(web ? { repositoryWebUrl: web } : {}) }
		} catch (error) {
			if (timedOut(error)) return { type: 'error', error: 'timeout' }
			throw error
		}
	}
}
