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
