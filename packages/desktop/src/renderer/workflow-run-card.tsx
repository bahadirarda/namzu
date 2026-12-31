import { createContext, useContext, useEffect, useState } from 'react'
import type { WorkflowRunView } from '../shared/protocol.js'
import { BackgroundJobsContext, BackgroundWorkContext } from './activity-actions.js'
import { ChevronRightIcon, LoaderCircleIcon, SquareIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { RunDots } from './workflow-run-dots.js'
import {
	canContinue,
	interruptedLine,
	isGoing,
	runCardLine,
	runEndLine,
	runOf,
	runOutcomeWord,
} from './workflow-run-model.js'
import './workflow.css'

/** What a card may do to its run: stop it, or pick a stopped one up where it stopped. */
export interface WorkflowActions {
	/** Resolves false where the run was not stopped: the card offers Stop again. */
	stop: (runId: string) => Promise<unknown>
	/** The runs a stop of which is on its way. */
	pending?: ReadonlySet<string>
	continueRun: (run: WorkflowRunView) => void
}
export const WorkflowActionsContext = createContext<WorkflowActions | null>(null)

/** The clock for a running card, once a second while the run goes. */
function useNow(active: boolean): number {
	const [now, setNow] = useState(() => Date.now())
	useEffect(() => {
		if (!active) return
		setNow(Date.now())
		const timer = setInterval(() => setNow(Date.now()), 1000)
		return () => clearInterval(timer)
	}, [active])
	return now
}

/**
 * The compact card under a "Ran workflow" row: its name, how many agents and how long, one dot per
 * agent. The whole card opens the run among the Background tasks; a running one has Stop.
 */
export function WorkflowRunCard({
	runId: knownId,
	name: knownName,
	described,
}: {
	runId?: string
	name?: string
	/** The purpose the call was made with: how a row read back from the saved conversation, which kept no run id, finds its run. */
	described?: string
}) {
	const jobs = useContext(BackgroundJobsContext)
	const open = useContext(BackgroundWorkContext)
	const actions = useContext(WorkflowActionsContext)
	const run = runOf(
		knownId
			? jobs?.jobs.find((job) => job.id === knownId)
			: described
				? jobs?.jobs
						.filter((job) => job.kind === 'workflow' && job.workflow?.description === described)
						.sort((a, b) => (b.workflow?.startedAt ?? 0) - (a.workflow?.startedAt ?? 0))[0]
				: undefined,
	)
	const runId = run?.runId ?? knownId ?? ''
	const name = knownName ?? run?.name ?? described ?? ''
	const going = run ? isGoing(run) : false
	const now = useNow(going)
	const [pressed, setStopping] = useState(false)
	const stopping = pressed || actions?.pending?.has(runId) === true
	useEffect(() => {
		if (!going) setStopping(false)
	}, [going])
	// The card appears once the engine lists the run; until then the row stands alone.
	if (!run) return null
	const outcome = runOutcomeWord(run)
	const offer = canContinue(run) && actions
	return (
		<div className="wf-card-wrap">
			<div className="wf-card" data-status={run.status} data-testid="workflow-card">
				<button
					type="button"
					className="wf-card-open"
					aria-label={`Open workflow ${name} in Background tasks`}
					disabled={!open}
					onClick={() => open?.({ id: runId, ...(going ? {} : { finished: true }) })}
				>
					<span className="wf-card-head">
						<span className="wf-card-name">{name}</span>
						<ChevronRightIcon className="wf-card-chevron" aria-hidden="true" />
					</span>
					<span className="wf-card-line" data-testid="workflow-card-line">
						{runCardLine(run, now)}
						{outcome && <span className="wf-card-outcome"> · {outcome}</span>}
					</span>
					<RunDots run={run} />
				</button>
				{going && actions && (
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									variant="ghost-muted"
									size="icon-xs"
									className="wf-card-stop"
									aria-label={`Stop workflow ${name}`}
									disabled={stopping}
									onClick={() => {
										setStopping(true)
										void actions.stop(runId).then(
											(done) => done === false && setStopping(false),
											() => setStopping(false),
										)
									}}
								/>
							}
						>
							{stopping ? <LoaderCircleIcon className="task-spinner" /> : <SquareIcon />}
						</TooltipTrigger>
						<TooltipPopup side="top">{stopping ? 'Stopping…' : 'Stop'}</TooltipPopup>
					</Tooltip>
				)}
			</div>
			{run.interrupted && offer && (
				<p className="wf-note" data-testid="workflow-interrupted">
					{interruptedLine(run)}{' '}
					<button type="button" className="wf-link" onClick={() => actions?.continueRun(run)}>
						Continue it
					</button>
				</p>
			)}
		</div>
	)
}

/** The quiet line that says the run ended: "Background workflow completed · … · took 3s". */
export function WorkflowEndLine({ runId }: { runId: string }) {
	const jobs = useContext(BackgroundJobsContext)
	const run = runOf(jobs?.jobs.find((job) => job.id === runId))
	const line = run ? runEndLine(run) : undefined
	if (!line) return null
	return (
		<p className="wf-end" data-testid="workflow-end-line">
			{line}
		</p>
	)
}
