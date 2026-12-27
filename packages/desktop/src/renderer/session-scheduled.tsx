import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'
import { ClockIcon } from './icons.js'
import { futureTime, isHiddenByDefault, nextRunAt, statusChip } from './schedule-model.js'
import { OPEN_SCHEDULED_EVENT } from './schedule-open.js'
import { useSchedule } from './schedule-store.js'

/** The tasks whose runs go on in this conversation. */
export const tasksGoingOnIn = (
	jobs: readonly ScheduleJobSummaryAnswer[] | undefined,
	sessionId: string | undefined,
): ScheduleJobSummaryAnswer[] =>
	sessionId
		? (jobs ?? []).filter((job) => job.conversation === sessionId && !isHiddenByDefault(job))
		: []

/**
 * In a conversation's details: each task that goes on here, with when it runs next or where it
 * stands. A row opens the task.
 */
export function SessionScheduled({
	api,
	sessionId,
}: {
	api: Parameters<typeof useSchedule>[0]
	sessionId: string | undefined
}) {
	const tasks = tasksGoingOnIn(useSchedule(api).jobs?.jobs, sessionId)
	if (tasks.length === 0) return null
	const now = new Date()
	return (
		<section className="session-section" aria-label="Scheduled">
			<div className="session-section-head">
				<h3>Scheduled</h3>
			</div>
			<ul className="session-list" data-testid="session-scheduled">
				{tasks.map((job) => {
					const next = nextRunAt(job)
					const said = next ? `Next run ${futureTime(next, now)}` : statusChip(job).label
					return (
						<li key={job.id}>
							<button
								type="button"
								className="session-row session-row-button"
								title={`${job.name}: ${said}`}
								onClick={() =>
									window.dispatchEvent(
										new CustomEvent(OPEN_SCHEDULED_EVENT, { detail: { name: job.name } }),
									)
								}
							>
								<ClockIcon aria-hidden="true" />
								<span className="session-label">{job.name}</span>
								<span className="session-value">{said}</span>
							</button>
						</li>
					)
				})}
			</ul>
		</section>
	)
}
