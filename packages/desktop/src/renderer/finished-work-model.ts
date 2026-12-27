import type { ThreadState } from '../shared/projection.js'
import type { JobView, LiveAgentActivity } from '../shared/protocol.js'
import { backgroundNote } from './background-tasks-model.js'
import { isDelegateTool } from './tool-transcript-presentation.js'
import { type RunAction, type TranscriptSegment, actionRunLabel } from './transcript-layout.js'

/** Background work that ended, as the reply that follows it reports it. */
export interface FinishedWork {
	/** `command` for a background shell job, `subagent` for a delegated agent. */
	kind: 'command' | 'subagent'
	/** The title the person sees on the row, the same string the model is told. */
	title: string
	/** When it ended, in epoch milliseconds. */
	at: number
	failed: boolean
	/** It was stopped before it could end by itself: neither finished nor failed. */
	stopped?: true
	/** The agent's conversation, to open its panel. */
	child?: string
	/** The job's id, to open the Background tasks pane at it. */
	jobId?: string
}

/** A job's title: what the model said it is for, else the first line of the command, cut at 60. */
export function jobTitle(description: string | undefined, command: string | undefined): string {
	const named = description?.replace(/\s+/g, ' ').trim()
	if (named) return named
	const line =
		(command ?? '')
			.split('\n')
			.find((part) => part.trim())
			?.trim() ?? ''
	if (!line) return 'Background command'
	return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line
}

/**
 * Which background work ended, and in front of which reply text it is reported: the first reply
 * after it ended, never the first reply of the group (that one says the work was started, and the
 * fold above it already counts the launches). Keyed by the message's index. Work still going, and
 * work whose end this window has not seen, has no row.
 */
export function finishedWorkBefore(
	thread: ThreadState,
	group: {
		segments: readonly (Pick<TranscriptSegment, 'user' | 'activity' | 'answer'> &
			Partial<Pick<TranscriptSegment, 'closing'>>)[]
	},
	live: ReadonlyMap<string, LiveAgentActivity> | undefined,
	jobs: readonly JobView[] | undefined,
): Map<number, FinishedWork[]> {
	const rows = new Map<number, FinishedWork[]>()
	if (!live && !jobs) return rows
	const ordered = group.segments.flatMap((segment) => [
		...segment.user.map((entry) => ({ entry, answer: false })),
		...segment.activity.map((entry) => ({ entry, answer: false })),
		// A note written on the way is not the reply that reports the work.
		...segment.answer.map((entry) => ({
			entry,
			answer: (segment.closing ?? segment.answer).includes(entry),
		})),
	])
	let firstReply: number | undefined
	for (const { entry, answer } of ordered) {
		if (!answer || entry.kind !== 'message') continue
		const message = thread.messages[entry.index]
		if (message?.role === 'assistant' && message.text.trim()) {
			firstReply = entry.index
			break
		}
	}
	ordered.forEach(({ entry }, position) => {
		if (entry.kind !== 'tool') return
		const tool = thread.tools[entry.id]
		if (!tool) return
		let work: FinishedWork | undefined
		if (isDelegateTool(tool)) {
			const recorded =
				tool.childSessionId ??
				(tool.facts?.kind === 'delegate' ? tool.facts.childSessionId : undefined)
			const agent = live
				? recorded
					? live.get(`session:${recorded}`)
					: live.get(`tool:${tool.toolCallId}`)
				: undefined
			const child = agent?.sessionId ?? recorded
			if (!agent || agent.running || agent.completedAt === undefined || !child) return
			// A paused agent has neither finished nor failed.
			if (agent.pausedCause !== undefined) return
			work = {
				kind: 'subagent',
				title:
					agent.title ??
					(tool.facts?.kind === 'delegate' ? tool.facts.description : undefined) ??
					'Subagent',
				at: agent.completedAt,
				failed: agent.status === 'failed',
				...(agent.status === 'cancelled' ? { stopped: true as const } : {}),
				child,
			}
		} else if (tool.facts?.kind === 'command' && tool.facts.background && tool.facts.jobId) {
			const jobId = tool.facts.jobId
			const job = jobs?.find((row) => row.id === jobId)
			if (!job || job.status === 'running' || job.completedAt === undefined) return
			work = {
				kind: 'command',
				title: jobTitle(
					tool.facts.description ?? job.description,
					tool.facts.command ?? job.command,
				),
				at: job.completedAt,
				// Judged as the step's own row judges it, so the two never disagree.
				failed: backgroundNote(job).tone === 'err',
				...(job.status === 'killed' ? { stopped: true as const } : {}),
				jobId,
			}
		}
		if (!work) return
		for (const later of ordered.slice(position + 1)) {
			if (!later.answer || later.entry.kind !== 'message') continue
			if (later.entry.index === firstReply) continue
			const message = thread.messages[later.entry.index]
			if (message?.role !== 'assistant' || !message.text.trim()) continue
			if ((message.time?.at ?? 0) < work.at) continue
			const found = rows.get(later.entry.index) ?? []
			found.push(work)
			rows.set(later.entry.index, found)
			return
		}
	})
	return rows
}

/** The collapsed row's words for work that ended: "Finished 2 background commands, finished a subagent". */
export function finishedWorkLabel(work: readonly FinishedWork[]): string {
	const actions: RunAction[] = work.map((item) => ({
		kind: item.kind === 'command' ? 'command' : 'delegate',
		state: item.failed ? 'failed' : 'completed',
		finished: item.kind,
	}))
	const label = actionRunLabel(actions, false)
	const failed = work.filter((item) => item.failed).length
	const stopped = work.filter((item) => item.stopped).length
	const outcome = [failed ? `${failed} failed` : '', stopped ? `${stopped} stopped` : '']
		.filter(Boolean)
		.join(', ')
	return outcome ? `${label} (${outcome})` : label
}
