import type { Decision } from './decision-model.js'
import { ChevronRightIcon, ListChecksIcon, QuestionCircleIcon } from './icons.js'
import { MarkdownContent } from './message.js'
import { PersonText } from './person-text.js'
import type { ToolTranscriptState } from './tool-transcript-presentation.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import './decision-row.css'

/**
 * A question and its answers, or a plan and what was decided about it, where it happened. What the
 * person said is in view; a plan's text opens from its line.
 */
export function DecisionRow({
	toolCallId,
	state,
	label,
	decision,
}: {
	toolCallId: string
	state: ToolTranscriptState
	label: string
	decision: Decision
}) {
	const Icon = decision.kind === 'plan' ? ListChecksIcon : QuestionCircleIcon
	const line = (
		<>
			<Icon className="tool-icon" aria-hidden="true" />
			<span className="tool-label">{label}</span>
		</>
	)
	const props = {
		className: `tool decision-row ${state}`,
		'data-tool-call-id': toolCallId,
		'data-tool-state': state,
		'data-decision': decision.kind,
	}
	if (decision.kind === 'questions')
		return (
			<div {...props}>
				<div className="tool-trigger tool-summary">{line}</div>
				{decision.items.length > 0 && (
					<dl className="decision-answers">
						{decision.items.map((item, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a finished call's list never reorders
							<div key={index}>
								<dt>
									{item.header && `${item.header}: `}
									{item.question}
								</dt>
								{item.picked && <dd>{item.picked}</dd>}
								{item.own && (
									<dd>
										<PersonText text={item.unit ? `${item.own} ${item.unit}` : item.own} />
									</dd>
								)}
								{item.unanswered && <dd className="decision-note">Not answered</dd>}
							</div>
						))}
					</dl>
				)}
				{decision.missing && <p className="decision-body decision-note">{decision.missing}</p>}
			</div>
		)
	const said = (
		<>
			{decision.mode && <p className="decision-body decision-note">Mode: {decision.mode}</p>}
			{decision.feedback && (
				<div className="decision-body">
					<p className="decision-note">You wrote:</p>
					<PersonText text={decision.feedback} />
				</div>
			)}
			{decision.missing && <p className="decision-body decision-note">{decision.missing}</p>}
		</>
	)
	if (!decision.plan)
		return (
			<div {...props}>
				<div className="tool-trigger tool-summary">{line}</div>
				{said}
			</div>
		)
	return (
		<Collapsible {...props}>
			<CollapsibleTrigger className="tool-trigger">
				{line}
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
			</CollapsibleTrigger>
			{said}
			<CollapsiblePanel>
				<section className="decision-body decision-plan" aria-label="Plan text" data-prose>
					<p className="decision-note">The plan:</p>
					<MarkdownContent text={decision.plan} settled />
					{decision.clipped && (
						<p className="decision-note">The end of this plan was too long to keep.</p>
					)}
				</section>
			</CollapsiblePanel>
		</Collapsible>
	)
}
