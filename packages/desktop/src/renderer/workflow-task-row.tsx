import { useEffect, useRef, useState } from 'react'
import {
	type JobView,
	WAITING_FOR_NETWORK,
	type WorkflowAgentView,
	type WorkflowRunView,
} from '../shared/protocol.js'
import {
	CheckIcon,
	ChevronRightIcon,
	CircleIcon,
	LoaderCircleIcon,
	SquareIcon,
	XIcon,
} from './icons.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import {
	agentTime,
	canContinue,
	interruptedLine,
	isGoing,
	phaseCount,
	phaseGroups,
	runOf,
	runOutcomeWord,
	runRowLine,
	runTime,
} from './workflow-run-model.js'
import './workflow.css'

/** What the row may do for its run. Each is the person's own click. */
export interface WorkflowRowActions {
	/** Resolves false where the run was not stopped: its row offers Stop again. */
	stop: (runId: string) => Promise<unknown>
	/** The runs a stop of which is on its way. */
	pending?: ReadonlySet<string>
	skipAgent?: (runId: string, index: number) => Promise<unknown>
	openAgent?: (sessionId: string, label: string) => void
	continueRun?: (run: WorkflowRunView) => void
}

function AgentMark({ status }: { status: WorkflowAgentView['status'] }) {
	if (status === 'done')
		return <CheckIcon className="wf-agent-mark" data-kind="done" aria-hidden="true" />
	if (status === 'running')
		return (
			<LoaderCircleIcon
				className="wf-agent-mark task-spinner"
				data-kind="running"
				aria-hidden="true"
			/>
		)
	if (status === 'failed' || status === 'skipped')
		return <XIcon className="wf-agent-mark" data-kind={status} aria-hidden="true" />
	return <CircleIcon className="wf-agent-mark" data-kind="queued" aria-hidden="true" />
}

const STATUS_WORDS: Record<WorkflowAgentView['status'], string> = {
	done: 'Done',
	running: 'Running',
	failed: 'Failed',
	skipped: 'Skipped',
	queued: 'Waiting',
}

/**
 * A workflow run among the Background tasks: its name and time, how many agents and tokens, and,
 * opened, each phase with its agents and how long each took. An agent opens its own transcript.
 */
export function WorkflowTaskRow({
	job,
	now,
	open,
	onOpenChange,
	actions,
}: {
	job: JobView
	now: number
	open: boolean
	onOpenChange: (open: boolean) => void
	actions: WorkflowRowActions
}) {
	const run = runOf(job)
	const [pressed, setStopping] = useState(false)
	const [error, setError] = useState('')
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])
	const going = run ? isGoing(run) : false
	useEffect(() => {
		if (!going) setStopping(false)
	}, [going])
	if (!run) return null
	const stopping = pressed || actions.pending?.has(run.runId) === true
	const outcome = runOutcomeWord(run)
	const groups = phaseGroups(run)
	const stop = async () => {
		setStopping(true)
		setError('')
		try {
			if ((await actions.stop(run.runId)) === false && mounted.current) setStopping(false)
		} catch (failure) {
			if (mounted.current) {
				setStopping(false)
				setError(plainErrorText(failure, 'stop the workflow'))
			}
		}
	}
	return (
		<Collapsible
			className="task wf-task"
			data-job-id={job.id}
			data-job-status={job.status}
			data-testid="workflow-task"
			open={open}
			onOpenChange={onOpenChange}
		>
			<div className="task-heading wf-task-heading">
				<CollapsibleTrigger
					className="task-trigger wf-task-trigger"
					aria-label={`Details of ${run.name}`}
				>
					<span className="wf-task-text">
						<span className="wf-task-top">
							<span className="task-title" title={run.name}>
								{run.name}
							</span>
							<ChevronRightIcon className="task-chevron" aria-hidden="true" />
						</span>
						<span className="wf-task-sub">{runRowLine(run)}</span>
					</span>
				</CollapsibleTrigger>
				<span
					className="task-caption wf-task-caption"
					data-tone={outcome === 'Failed' ? 'danger' : 'muted'}
				>
					{going && stopping ? (
						<span className="task-words">Stopping…</span>
					) : outcome ? (
						<span className="task-words">{outcome}</span>
					) : null}
					<span className="task-time" data-testid="task-time">
						{runTime(run, now)}
					</span>
				</span>
				{going ? (
					<Button
						variant="ghost-muted"
						size="icon-xs"
						className="task-stop"
						disabled={stopping}
						aria-label={`Stop workflow ${run.name}`}
						title={stopping ? 'Stopping…' : 'Stop'}
						onClick={() => void stop()}
					>
						{stopping ? <LoaderCircleIcon className="task-spinner" /> : <SquareIcon />}
					</Button>
				) : (
					<span className="task-stop-slot" aria-hidden="true" />
				)}
			</div>
			{error && (
				<p role="alert" className="task-note task-note-error">
					{error}
				</p>
			)}
			{run.interrupted && actions.continueRun && canContinue(run) && (
				<p className="task-note wf-task-note">
					{interruptedLine(run)}{' '}
					<button type="button" className="wf-link" onClick={() => actions.continueRun?.(run)}>
						Continue it
					</button>
				</p>
			)}
			<CollapsiblePanel>
				{open && (
					<div className="wf-detail" data-testid="workflow-detail">
						{run.error && <p className="wf-detail-error">{run.error}</p>}
						{groups.map((group) => (
							<section key={group.phase?.index ?? 'loose'} className="wf-phase">
								{group.phase && (
									<h4 className="wf-phase-head" title={group.phase.detail}>
										<span className="wf-phase-title">{group.title}</span>
										<span
											className="wf-phase-count"
											data-failed={phaseCount(group.phase).failed || undefined}
										>
											{phaseCount(group.phase).text}
										</span>
									</h4>
								)}
								{group.agents.length > 0 && (
									<table className="wf-table">
										<thead>
											<tr>
												<th scope="col">Agent</th>
												<th scope="col" className="wf-time-col">
													Time
												</th>
											</tr>
										</thead>
										<tbody>
											{group.agents.map((agent) => {
												const time = agentTime(agent, now)
												const label = agent.label || `Agent ${agent.index}`
												return (
													<tr key={agent.index} data-status={agent.status}>
														<td>
															<span className="wf-agent">
																<AgentMark status={agent.status} />
																{agent.sessionId && actions.openAgent ? (
																	<button
																		type="button"
																		className="wf-agent-open"
																		title={agent.error ?? `${STATUS_WORDS[agent.status]}: ${label}`}
																		onClick={() =>
																			actions.openAgent?.(agent.sessionId as string, label)
																		}
																	>
																		{label}
																	</button>
																) : (
																	<span className="wf-agent-name" title={agent.error ?? label}>
																		{label}
																	</span>
																)}
																{agent.status === 'running' && agent.waiting && (
																	<span className="wf-agent-waiting">{WAITING_FOR_NETWORK}</span>
																)}
																<span className="sr-only">{STATUS_WORDS[agent.status]}</span>
															</span>
														</td>
														<td className="wf-time-col">
															{agent.status === 'running' && actions.skipAgent ? (
																<button
																	type="button"
																	className="wf-link wf-skip"
																	onClick={() => void actions.skipAgent?.(run.runId, agent.index)}
																>
																	Skip
																</button>
															) : null}
															{time}
														</td>
													</tr>
												)
											})}
										</tbody>
									</table>
								)}
							</section>
						))}
						{run.agentCount > run.agents.length && (
							<p className="wf-detail-more">
								{run.agentCount - run.agents.length} more agents are not listed.
							</p>
						)}
					</div>
				)}
			</CollapsiblePanel>
		</Collapsible>
	)
}
