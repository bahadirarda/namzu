import type { WorkflowRunView } from '../shared/protocol.js'
import { dotsLabel, runDots } from './workflow-run-model.js'
import './workflow.css'

/** One small dot per agent, in the order the script asked for them; a big run is one thin bar. */
export function RunDots({ run }: { run: WorkflowRunView }) {
	const dots = runDots(run)
	if (dots.total === 0) return null
	if (dots.kind === 'bar') {
		const percent = Math.round((dots.done / dots.total) * 100)
		return (
			<span
				className="wf-bar"
				role="img"
				aria-label={dotsLabel(run)}
				data-testid="workflow-dots"
				data-kind="bar"
			>
				<span className="wf-bar-fill" style={{ width: `${percent}%` }} />
			</span>
		)
	}
	return (
		<span className="wf-dots" role="img" aria-label={dotsLabel(run)} data-testid="workflow-dots">
			{dots.dots.map((kind, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: the dots are in the script's order and never reorder
				<span key={index} className="wf-dot" data-kind={kind} />
			))}
		</span>
	)
}
