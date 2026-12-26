/**
 * What the Namzu host says about who changed each line of a file last, read before anything trusts
 * it. The desktop half of `packages/cli/src/commands/desktop-host-blame.ts`.
 */
export const PROJECT_BLAME_METHOD = 'namzu/project/blame'

export interface BlameCommitView {
	/** All zeros for a line that is in no commit yet. */
	commitSha: string
	author: string
	/** Seconds since 1970. */
	authorTime: number
	summary: string
}

export interface BlameRangeView {
	startLine: number
	lineCount: number
	commitIndex: number
}

export type ProjectBlameView =
	| {
			type: 'success'
			commits: BlameCommitView[]
			/** Runs of lines in order. */
			ranges: BlameRangeView[]
			repositoryWebUrl?: string
	  }
	| { type: 'error'; error: 'not-found' | 'too-large' | 'timeout' }

const MAX_ITEMS = 200_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)
const whole = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function readProjectBlame(value: unknown): ProjectBlameView | null {
	if (!isRecord(value)) return null
	if (value.type === 'error') {
		const error = (['not-found', 'too-large', 'timeout'] as const).find((e) => e === value.error)
		return error ? { type: 'error', error } : null
	}
	const { commits, ranges, repositoryWebUrl } = value
	if (value.type !== 'success' || !Array.isArray(commits) || !Array.isArray(ranges)) return null
	if (commits.length > MAX_ITEMS || ranges.length > MAX_ITEMS) return null
	const read: BlameCommitView[] = []
	for (const item of commits) {
		if (
			!isRecord(item) ||
			typeof item.commitSha !== 'string' ||
			!/^[0-9a-f]{40,64}$/.test(item.commitSha) ||
			typeof item.author !== 'string' ||
			typeof item.summary !== 'string' ||
			typeof item.authorTime !== 'number'
		)
			return null
		read.push({
			commitSha: item.commitSha,
			author: item.author.slice(0, 200),
			authorTime: item.authorTime,
			summary: item.summary.slice(0, 300),
		})
	}
	const runs: BlameRangeView[] = []
	for (const item of ranges) {
		if (
			!isRecord(item) ||
			!whole(item.startLine) ||
			!whole(item.lineCount) ||
			!whole(item.commitIndex) ||
			item.commitIndex >= read.length
		)
			return null
		runs.push({
			startLine: item.startLine,
			lineCount: item.lineCount,
			commitIndex: item.commitIndex,
		})
	}
	return {
		type: 'success',
		commits: read,
		ranges: runs,
		...(typeof repositoryWebUrl === 'string' &&
		/^https:\/\/([\w-]+\.)*github\.com\/[\w.-]+\/[\w.-]+$/.test(repositoryWebUrl)
			? { repositoryWebUrl }
			: {}),
	}
}

/** The commit that line `line` (counted from 1) is from. */
export function blameOfLine(
	blame: Extract<ProjectBlameView, { type: 'success' }>,
	line: number,
): BlameCommitView | undefined {
	let low = 0
	let high = blame.ranges.length
	while (low < high) {
		const middle = (low + high) >> 1
		const range = blame.ranges[middle] as BlameRangeView
		if (line < range.startLine) high = middle
		else if (line >= range.startLine + range.lineCount) low = middle + 1
		else return blame.commits[range.commitIndex]
	}
	return undefined
}

export const isUncommitted = (commit: BlameCommitView | undefined) =>
	!commit || /^0+$/.test(commit.commitSha)
