import type { ThreadState } from '../shared/projection.js'
import { formatLineCount } from './changes-totals.js'
import { latestPlanTurn, planSummary } from './plan-row.js'
import { turnChanges } from './turn-changes.js'

export interface TurnProgress {
	/** The live plan, when this turn touched it. */
	plan?: {
		done: number
		total: number
		/** Where the first task in progress stands in the list; absent with none in progress. */
		step?: number
	}
	/** Lines this turn's edits added and removed. */
	added: number
	removed: number
}

/** What the running reply has come to so far; nothing once it ended, or with neither part. */
export function turnProgress(
	thread: Pick<ThreadState, 'running' | 'stopReason' | 'turn' | 'timeline' | 'tools' | 'tasks'>,
): TurnProgress | undefined {
	if (!thread.running || thread.stopReason !== undefined) return undefined
	const { timeline, tools, tasks, turn } = thread
	// An earlier turn's plan is still in the thread; it is shown only once this turn touches it.
	const summary = latestPlanTurn(thread) === turn ? planSummary(tasks) : undefined
	const changes = turnChanges({
		timeline: timeline.filter((entry) => entry.turn === turn),
		tools,
	}).get(turn)
	const plan = summary?.total
		? {
				done: summary.done,
				total: summary.total,
				...(summary.current ? { step: tasks.indexOf(summary.current) + 1 } : {}),
			}
		: undefined
	const added = changes?.added ?? 0
	const removed = changes?.removed ?? 0
	return plan || added || removed ? { ...(plan ? { plan } : {}), added, removed } : undefined
}

const RADIUS = 6
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** One line above the message box: the plan step with its ring, then the turn's changed lines. */
export function TurnProgressStrip({ progress }: { progress: TurnProgress }) {
	const { plan, added, removed } = progress
	const changed = added > 0 || removed > 0
	return (
		<div className="turn-progress" data-turn-progress>
			{plan && (
				<span className="turn-progress-part">
					<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
						<circle className="turn-progress-track" cx="8" cy="8" r={RADIUS} />
						{plan.done > 0 && (
							<circle
								className="turn-progress-fill"
								cx="8"
								cy="8"
								r={RADIUS}
								strokeDasharray={CIRCUMFERENCE}
								strokeDashoffset={CIRCUMFERENCE * (1 - plan.done / plan.total)}
								transform="rotate(-90 8 8)"
							/>
						)}
					</svg>
					{plan.step === undefined ? (
						<span className="sr-only">{`${plan.done} of ${plan.total} steps done`}</span>
					) : (
						<span>{`Step ${plan.step} of ${plan.total}`}</span>
					)}
				</span>
			)}
			{plan && changed && <span aria-hidden="true">·</span>}
			{changed && (
				<span className="turn-progress-part">
					{added > 0 && <span className="changes-added">+{formatLineCount(added)}</span>}
					{removed > 0 && <span className="changes-removed">−{formatLineCount(removed)}</span>}
				</span>
			)}
		</div>
	)
}
