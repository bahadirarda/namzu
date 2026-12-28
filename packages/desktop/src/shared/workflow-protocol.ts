import { type ThreadNews, readThreadNews } from './thread-news.js'

/**
 * The two words of a workflow run's end that the app and the engine must agree on. The engine says
 * a run ended; the app, when the conversation is idle, starts the turn that reports it by sending
 * this prompt: the mark and the run's id. The engine writes that turn's message itself.
 */
export const WORKFLOW_ENDED_NOTIFICATION = 'namzu/workflows/ended'
export const WORKFLOW_WAKE_PREFIX = '\u0001workflow-ended:'

/** Background commands ended with no turn reading: the same wake, for work that is not a workflow. */
export const WORK_ENDED_NOTIFICATION = 'namzu/work/ended'
export const WORK_WAKE_PREFIX = '\u0001work-ended'

/** Background commands that were cut off, named when their conversation is opened again. */
export const JOBS_CUT_NOTIFICATION = 'namzu/jobs/cut'

/** Under the length a line's title is cut at, with room for the count of the rest. */
const MAX_CUT_TITLE_CHARS = 180

/** A notice that reads: the conversation and the line that names its cut-off commands. */
export function readJobsCut(value: unknown): { sessionId: string; news: ThreadNews } | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
	const { sessionId, commands } = value as Record<string, unknown>
	if (typeof sessionId !== 'string' || sessionId.length === 0 || !Array.isArray(commands))
		return undefined
	const names = commands.filter((name): name is string => typeof name === 'string' && name !== '')
	// As many whole names as the line has room for; the rest are counted.
	const listed: string[] = []
	for (const name of names) {
		const quoted = `“${name}”`
		if (listed.length > 0 && [...listed, quoted].join(', ').length > MAX_CUT_TITLE_CHARS) break
		listed.push(quoted)
	}
	const more = names.length - listed.length
	const news = readThreadNews({
		event: 'cut',
		title: `${listed.join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
	})
	return news?.title ? { sessionId, news } : undefined
}

/**
 * A new Overview's first turn: the app starts it with this as the prompt, the engine writes the words the
 * model reads, and no message of the person's is drawn for it. Pinned equal to the engine's own constant.
 */
export const OVERVIEW_FIRST_TURN_PREFIX = '\u0001overview-first-turn'

/** A notice that reads: the conversation it is about and, for a thread, what it did. */
export function readWorkEnded(
	value: unknown,
): { sessionId: string; news?: ThreadNews } | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
	const { sessionId, news } = value as Record<string, unknown>
	if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
	const read = readThreadNews(news)
	return { sessionId, ...(read ? { news: read } : {}) }
}

export interface WorkflowEndedNotice {
	sessionId: string
	runId: string
}

/** A notice that reads; anything else is dropped. */
export function readWorkflowEnded(value: unknown): WorkflowEndedNotice | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
	const { sessionId, runId } = value as Record<string, unknown>
	return typeof sessionId === 'string' && typeof runId === 'string' && /^w[0-9a-z]{8}$/.test(runId)
		? { sessionId, runId }
		: undefined
}
