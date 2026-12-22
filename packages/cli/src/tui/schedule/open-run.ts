/**
 * How a person gets to the conversation of a scheduled run, in words: `/schedule show` and
 * `history` print it under each run, and the task screen says it when the run cannot be opened in
 * place.
 */

import type { OpenRunWords } from '../../schedule/commands/list.js'
import { resumeCommand } from '../../schedule/resume-command.js'
import type { ScheduleHome } from '../../schedule/service/homes.js'
import type { ScheduleJob, ScheduleJobState } from '../../schedule/types.js'

export function openRunWords(
	job: ScheduleJob,
	state: Pick<ScheduleJobState, 'activeRun' | 'archivedSessions'>,
): OpenRunWords {
	const archived = new Set(state.archivedSessions ?? [])
	return (record) => {
		if (record.kind !== 'run' || !record.sessionId) return undefined
		if (record.status === 'running')
			return 'still running; its conversation can be opened when it finishes'
		const command = resumeCommand(job, record.sessionId)
		if (archived.has(record.sessionId))
			return `archived with older runs: bring it back with /unarchive in its folder, then: ${command}`
		if (record.status !== 'awaiting-approval') return `open it: ${command}`
		const handoff = state.activeRun?.runId === record.runId && state.activeRun.handoff
		return `${handoff ? 'when that is done, continue it' : 'answer it'}: ${command}`
	}
}

/**
 * A service's runs are stored in its own home, where a plain `namzu resume` does not look.
 * Undefined for a task of this home.
 */
export function serviceHomeNote(at: Pick<ScheduleHome, 'service' | 'home'>): string | undefined {
	return at.service
		? `That conversation is kept in the home of the service ${at.service}: set NAMZU_HOME to ${at.home} before the command.`
		: undefined
}
