import type { AcpTask } from '@namzu/sdk'
import { useContext, useState } from 'react'
import { DisclosureContext } from './activity-actions.js'
import { CheckIcon, ChevronRightIcon, ListTodoIcon, LoaderCircleIcon, XIcon } from './icons.js'
import { type PlanChange, planLabel, planSummary, planVisibleTasks } from './plan-row.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import './plan-row.css'

const stateText: Record<AcpTask['status'], string> = {
	completed: 'Done',
	in_progress: 'In progress',
	failed: 'Failed',
	pending: 'Not started',
}

function StepMark({ status }: { status: AcpTask['status'] }) {
	if (status === 'completed') return <CheckIcon aria-hidden="true" />
	if (status === 'failed') return <XIcon aria-hidden="true" />
	if (status === 'in_progress')
		return <LoaderCircleIcon className="plan-spinner" aria-hidden="true" />
	return <span className="plan-pending-mark" aria-hidden="true" />
}

/** Done is a muted disc with a check, current a spinning arc, not started a dashed ring (failed a disc with a cross). */
export function BoxMark({ status }: { status: AcpTask['status'] }) {
	return (
		<svg className="plan-box-mark" viewBox="0 0 16 16" aria-hidden="true">
			{status === 'completed' || status === 'failed' ? (
				<>
					<circle
						className="plan-box-disc"
						data-failed={status === 'failed' ? '' : undefined}
						cx="8"
						cy="8"
						r="8"
					/>
					<path
						className="plan-box-glyph"
						d={
							status === 'completed'
								? 'M4.75 8.25 7 10.5 11.25 5.75'
								: 'M5.5 5.5 10.5 10.5M10.5 5.5 5.5 10.5'
						}
					/>
				</>
			) : status === 'in_progress' ? (
				<>
					<circle className="plan-box-arc" cx="8" cy="8" r="7" />
					<path className="plan-box-arc-head" d="M8 1A7 7 0 0 1 15 8" />
				</>
			) : (
				<circle className="plan-box-ring" cx="8" cy="8" r="7" />
			)}
		</svg>
	)
}

/** The words a step reads in: the working step in its present tense, every other one by its subject. */
export function stepText(task: AcpTask, working: boolean): string {
	return working && task.activeForm ? task.activeForm : task.subject
}

/** The list with its "+N more" pressed or not; the press is kept with the other opened things. */
function useAllTasks(tasks: readonly AcpTask[], moreKey: string | undefined) {
	const store = useContext(DisclosureContext)
	const [chosen, setChosen] = useState(false)
	const all = (moreKey ? store?.choices[moreKey] : undefined) ?? chosen
	const { shown, more } = planVisibleTasks(tasks)
	const showAll = () => {
		setChosen(true)
		if (moreKey) store?.choose(moreKey, true)
	}
	return { shown: all ? tasks : shown, more: all ? 0 : more, showAll }
}

/**
 * The plan of one turn: a card at the top of it, one row per step. Done steps and waiting steps read muted,
 * the working step reads in normal text with a spinner. Once the turn has ended nothing spins: a step left
 * unfinished shows as not done.
 */
export function PlanBox({
	tasks,
	turnLive = true,
	moreKey,
}: {
	tasks: readonly AcpTask[]
	turnLive?: boolean
	/** Where the "+N more" press is kept. */
	moreKey?: string
}) {
	const { shown, more, showAll } = useAllTasks(tasks, moreKey)
	if (!planSummary(tasks).total) return null
	return (
		<section className="plan-box" aria-label="Plan">
			<ul className="plan-box-steps">
				{shown.map((task) => {
					const status = task.status === 'in_progress' && !turnLive ? 'pending' : task.status
					return (
						<li key={task.taskId} data-status={status}>
							<BoxMark status={status} />
							<span className="plan-subject" title={stepText(task, status === 'in_progress')}>
								{stepText(task, status === 'in_progress')}
							</span>
							<span className="sr-only">{`, ${stateText[status].toLowerCase()}`}</span>
						</li>
					)
				})}
			</ul>
			{more > 0 && (
				<button type="button" className="plan-more" onClick={showAll}>
					+{more} more
				</button>
			)}
		</section>
	)
}

/**
 * The plan inside the work block: one row that updates in place by task id, folded to a checklist.
 * The task tools' own rows never draw; this is where they went.
 */
export function PlanRow({
	tasks,
	turnLive,
	open,
	onOpenChange,
	moreKey,
	changes,
}: {
	tasks: readonly AcpTask[]
	turnLive: boolean
	/** The person's saved choice; without one the row folds. */
	open?: boolean
	onOpenChange?: (open: boolean) => void
	/** Where the "+N more" press is kept. */
	moreKey?: string
	/** What the turn's calls did, said where no list is left to draw. */
	changes?: readonly PlanChange[]
}) {
	const [chosen, setChosen] = useState<boolean>()
	const { shown, more, showAll } = useAllTasks(tasks, moreKey)
	const summary = planSummary(tasks)
	// The tool call can land a moment before the first task does.
	if (!summary.total)
		return turnLive ? null : (
			<PlanTouched changes={changes} open={open} onOpenChange={onOpenChange} />
		)
	const label = planLabel(summary, turnLive)
	const live = label.tone === 'live'
	return (
		<Collapsible
			className={`tool tool-group plan-row${live ? ' active' : ''}`}
			data-tone={label.tone}
			// A plan with steps left reads open; the person's own choice always wins.
			open={open ?? chosen ?? !summary.finished}
			onOpenChange={(next) => {
				if (onOpenChange) onOpenChange(next)
				else setChosen(next)
			}}
		>
			<CollapsibleTrigger className="tool-trigger tool-run-trigger plan-trigger">
				<ListTodoIcon className="tool-icon" aria-hidden="true" />
				<span className="tool-label plan-label">
					{label.text}
					{label.current && <span className="plan-current"> · {label.current}</span>}
				</span>
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
			</CollapsibleTrigger>
			<CollapsiblePanel keepMounted>
				<ul className="plan-steps" aria-label="Plan">
					{shown.map((task) => (
						<li key={task.taskId} data-status={task.status}>
							<span className="plan-mark">
								<StepMark status={task.status} />
							</span>
							<span className="plan-subject">{task.subject}</span>
							<span className="plan-state">{stateText[task.status]}</span>
						</li>
					))}
				</ul>
				{more > 0 && (
					<button type="button" className="plan-more" onClick={showAll}>
						+{more} more
					</button>
				)}
			</CollapsiblePanel>
		</Collapsible>
	)
}

/**
 * An earlier turn that changed the plan: a quiet line that says what changed. One change is the
 * line itself; several open from it, one line each.
 */
export function PlanTouched({
	changes = [],
	open,
	onOpenChange,
}: {
	changes?: readonly PlanChange[]
	/** The person's saved choice; without one the line is closed. */
	open?: boolean
	onOpenChange?: (open: boolean) => void
}) {
	const [chosen, setChosen] = useState<boolean>()
	const only = changes.length === 1 ? changes[0] : undefined
	if (changes.length < 2)
		return (
			<div className="tool plan-row plan-touched" data-tone="muted">
				<div className="tool-trigger tool-summary">
					<ListTodoIcon className="tool-icon" aria-hidden="true" />
					<span className="tool-label plan-label">{only?.text ?? 'Updated tasks'}</span>
				</div>
			</div>
		)
	return (
		<Collapsible
			className="tool plan-row plan-touched"
			data-tone="muted"
			open={open ?? chosen ?? false}
			onOpenChange={(next) => {
				if (onOpenChange) onOpenChange(next)
				else setChosen(next)
			}}
		>
			<CollapsibleTrigger className="tool-trigger tool-run-trigger plan-trigger">
				<ListTodoIcon className="tool-icon" aria-hidden="true" />
				<span className="tool-label plan-label">Updated tasks</span>
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
			</CollapsibleTrigger>
			<CollapsiblePanel>
				<ul className="plan-steps plan-changes" aria-label="Task changes">
					{changes.map((change) => (
						<li key={change.id} data-status={change.failed ? 'failed' : undefined}>
							<span className="plan-subject">{change.text}</span>
						</li>
					))}
				</ul>
			</CollapsiblePanel>
		</Collapsible>
	)
}
