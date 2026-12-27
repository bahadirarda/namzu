import { useContext } from 'react'
import { BackgroundWorkContext, type DelegationActions } from './activity-actions.js'
import { type FinishedWork, finishedWorkLabel } from './finished-work-model.js'
import { FoldChevron } from './fold-chevron.js'
import { ChevronRightIcon } from './icons.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import './finished-work-row.css'

/** The row's trailing action: the word, then a chevron. */
export function RowAction({
	label,
	onClick,
}: {
	label: string
	onClick: () => void
}) {
	return (
		<button type="button" className="row-action" onClick={onClick}>
			{label}
			<ChevronRightIcon className="row-action-chevron" aria-hidden="true" />
		</button>
	)
}

/**
 * Between two pieces of reply text: what finished since the last one, as one folded row in the
 * same style as the fold above a reply. Opened, it lists the finished work by its title with a way
 * to its output or its agent. It stands in for the separate "Report from subagent" rows.
 */
export function FinishedWorkRow({
	work,
	delegation,
}: {
	work: readonly FinishedWork[]
	delegation?: DelegationActions
}) {
	const openBackground = useContext(BackgroundWorkContext)
	const label = finishedWorkLabel(work)
	return (
		<Collapsible className="turn-activity finished-work" data-finished-work="">
			<CollapsibleTrigger className="activity-trigger" data-sentence="">
				<span className="activity-text">
					<span className="activity-words">
						<span className="transcript-phase-label">
							<span className="transcript-phase-text">{label}</span>
						</span>
					</span>
				</span>
				<FoldChevron />
			</CollapsibleTrigger>
			<CollapsiblePanel>
				<div className="activity-entries">
					<div className="activity-block">
						{work.map((item) => (
							<div
								key={`${item.kind}:${item.jobId ?? item.child}`}
								className="tool group-row"
								data-group-row={item.kind}
								data-state={item.failed ? 'failed' : item.stopped ? 'stopped' : 'completed'}
							>
								<span className="group-row-title">{item.title}</span>
								{item.failed || item.stopped ? (
									<span className={`group-row-note ${item.failed ? 'err' : 'dim'}`}>
										{item.failed ? 'Failed' : 'Stopped'}
									</span>
								) : null}
								{item.kind === 'subagent' && item.child && delegation ? (
									<RowAction
										label="Open"
										onClick={() => delegation.open(item.child as string, item.title)}
									/>
								) : item.jobId && openBackground ? (
									<RowAction
										label="Open"
										onClick={() => openBackground({ id: item.jobId as string })}
									/>
								) : null}
							</div>
						))}
					</div>
				</div>
			</CollapsiblePanel>
		</Collapsible>
	)
}
