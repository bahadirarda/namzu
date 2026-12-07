import type { WorkflowReviewView } from '../shared/protocol.js'
import { workflowReviewWords } from './workflow-run-model.js'
import './workflow.css'

/** The body of the card before a workflow starts: what it is, its steps and limits, the script behind a disclosure. */
export function WorkflowReviewBody({ review }: { review: WorkflowReviewView }) {
	const words = workflowReviewWords(review)
	return (
		<div className="wf-review" data-testid="workflow-review">
			{words.name && <p className="wf-review-name">{words.name}</p>}
			{words.description && <p className="wf-review-purpose">{words.description}</p>}
			{words.unreadable && <p className="approval-note">{words.unreadable}</p>}
			{words.resume && <p className="approval-note wf-review-resume">{words.resume}</p>}
			{words.steps.length > 0 && (
				<ol className="wf-review-steps">
					{words.steps.map((step, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: the steps are in the script's order and never reorder
						<li key={index}>
							<span className="wf-review-step-title">{step.title}</span>
							{step.detail && <span className="wf-review-step-detail"> — {step.detail}</span>}
						</li>
					))}
				</ol>
			)}
			<p className="approval-note">{words.limits}</p>
			<p className="approval-note">{words.where}</p>
			<details className="wf-review-script">
				<summary>Show script</summary>
				{/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region */}
				<pre className="wf-review-code" tabIndex={0}>
					{review.script}
				</pre>
				{review.scriptCut && (
					<p className="approval-note">The script is longer than this; only the start is shown.</p>
				)}
			</details>
		</div>
	)
}
