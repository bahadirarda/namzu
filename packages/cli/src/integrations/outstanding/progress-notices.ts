/**
 * The one kind of message the host pushes to the model about work that is
 * still going, so that it need not ask: a phase note when a workflow run moves
 * on to its next phase. It rides along with the next request and never wakes an
 * idle session, because it carries no news a person is waiting for.
 *
 * A background command that is quiet is not announced to the model. Its exit
 * wakes the session, and until then the person sees it counted in the status
 * area; a message that sent the model to look at a silent command only taught
 * it to poll. Pure over the facts the caller passes, so a fake clock drives it.
 */

import { type OutstandingFacts, currentPhase } from './collect.js'

/** How often the terminal looks, whether or not a run changed. */
export const PROGRESS_LOOK_MS = 15_000

/** Closest two looks may be, however often a run reports. */
export const PROGRESS_LOOK_MIN_GAP_MS = 1_000

/** Keys of phase notes start with this; every other key is a message that wakes. */
export const PHASE_NOTE_KEY_PREFIX = 'progress:phase:'

export interface ProgressNotice {
	/** Unique per message, so the host can keep it until the model has read it. */
	readonly key: string
	readonly text: string
	/** Whether an idle session should start a turn to read it. */
	readonly wakes: boolean
	/** The workflow run a phase note is about. */
	readonly runId?: string
	/** The host should forget the message under `key`: it no longer holds. `text` is empty. */
	readonly retired?: true
}

export interface ProgressNotices {
	/** Notes for what changed since the previous look. The first look only records. */
	look(facts: OutstandingFacts): readonly ProgressNotice[]
}

export function createProgressNotices(): ProgressNotices {
	const phases = new Map<string, number>()
	return {
		look(facts) {
			const notices: ProgressNotice[] = []
			const running = new Set<string>()
			for (const view of facts.workflows) {
				if (view.status !== 'running') continue
				running.add(view.runId)
				const phase = currentPhase(view)
				if (!phase) continue
				const seen = phases.get(view.runId)
				phases.set(view.runId, Math.max(seen ?? phase.index, phase.index))
				if (seen === undefined || phase.index <= seen) continue
				const counts = { running: 0, queued: 0, done: 0, failed: 0 }
				for (const agent of view.agents) {
					if (agent.status === 'running') counts.running++
					else if (agent.status === 'queued') counts.queued++
					else if (agent.status === 'done') counts.done++
					else if (agent.status === 'failed') counts.failed++
				}
				notices.push({
					key: `${PHASE_NOTE_KEY_PREFIX}${view.runId}:${phase.index}`,
					runId: view.runId,
					wakes: false,
					text: `Workflow "${view.name}" (${view.runId}) moved on to phase ${phase.index}/${phase.total}${phase.title ? ` "${phase.title}"` : ''}: ${counts.running} running, ${counts.queued} queued, ${counts.done} done${counts.failed > 0 ? `, ${counts.failed} failed` : ''}. This is a progress note and not a result; the result arrives when the run ends. Nothing needs doing.`,
				})
			}
			for (const id of [...phases.keys()]) if (!running.has(id)) phases.delete(id)

			return notices
		},
	}
}

/** Whether anything in the pending map is news enough to start a turn for. */
export function noticesWakeASession(pending: ReadonlyMap<string, string>): boolean {
	for (const key of pending.keys()) if (!key.startsWith(PHASE_NOTE_KEY_PREFIX)) return true
	return false
}

/** Forget the phase notes of a run that has ended: its completion message says the rest. */
export function dropPhaseNotes(pending: Map<string, string>, runId: string): void {
	for (const key of [...pending.keys()]) {
		if (key.startsWith(`${PHASE_NOTE_KEY_PREFIX}${runId}:`)) pending.delete(key)
	}
}

/**
 * What a turn that starts now is told about the pending messages: the runs
 * that ended under their own heading, and the progress notes under another, so
 * a phase change is never described as an end.
 */
export function describePendingWorkflowNotices(
	pending: ReadonlyMap<string, string>,
): string | undefined {
	const ended: string[] = []
	const progress: string[] = []
	const parts: string[] = []
	for (const [key, text] of pending) {
		if (key.startsWith(PHASE_NOTE_KEY_PREFIX)) {
			progress.push(text)
		} else if (key.startsWith('orphan:agents:')) {
			// Agents cut by a session's end say what they are themselves.
			parts.push(text)
		} else ended.push(text)
	}
	if (ended.length > 0)
		parts.push(`Workflows that ended since your last turn:\n\n${ended.join('\n\n')}`)
	if (progress.length > 0)
		parts.push(`Progress notes on running work since your last turn:\n\n${progress.join('\n\n')}`)
	return parts.length > 0 ? parts.join('\n\n') : undefined
}
