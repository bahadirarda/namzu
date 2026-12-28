import { CopyButton } from './copy-button.js'
import type { Decision, DecisionQuestion } from './decision-model.js'
import { CheckIcon, ChevronRightIcon, ListChecksIcon, QuestionCircleIcon } from './icons.js'
import { MarkdownContent } from './message.js'
import { PersonText } from './person-text.js'
import { ScrollBox } from './scroll-box.js'
import type { ToolTranscriptState } from './tool-transcript-presentation.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import './step-box.css'
import './decision-row.css'

/** What they typed themselves, with what a number is counted in. */
function OwnAnswer({ item }: { item: DecisionQuestion }) {
	return item.own ? (
		<dd>
			<PersonText plain text={item.unit ? `${item.own} ${item.unit}` : item.own} />
		</dd>
	) : null
}

/**
 * Answered questions as one card: each question with what was chosen under it. A single question's
 * choice stands in a filled row with a check; several have no fill, and each keeps the short name
 * that tells it from the others.
 */
function AnsweredCard({ items }: { items: DecisionQuestion[] }) {
	const several = items.length > 1
	return (
		<dl className="decision-card" data-several={several ? '' : undefined}>
			{items.map((item, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a finished call's list never reorders
				<div key={index}>
					<dt>
						{several && item.header && `${item.header}: `}
						{item.question}
					</dt>
					{item.picked &&
						(several ? (
							<dd>{item.picked}</dd>
						) : (
							<dd className="decision-choice">
								<span>{item.picked}</span>
								<CheckIcon aria-hidden="true" />
							</dd>
						))}
					<OwnAnswer item={item} />
					{item.unanswered && <dd className="decision-note">Not answered</dd>}
				</div>
			))}
		</dl>
	)
}

/**
 * A question and its answers, or a plan and what was decided about it, where it happened. What the
 * person said is in view; a plan's text opens from its line.
 */
export function DecisionRow({
	toolCallId,
	state,
	label,
	decision,
	open,
	onOpenChange,
}: {
	toolCallId: string
	state: ToolTranscriptState
	label: string
	decision: Decision
	/** Whether the plan's text is open, kept outside the row. */
	open?: boolean
	onOpenChange?: (open: boolean) => void
}) {
	const Icon = decision.kind === 'plan' ? ListChecksIcon : QuestionCircleIcon
	// The word that says the row waits for the person carries the warning colour.
	const word = state === 'waiting' && label.startsWith('Waiting ') ? 'Waiting' : undefined
	const line = (
		<>
			<Icon className="tool-icon" aria-hidden="true" />
			<span className="tool-label">
				{word ? (
					<>
						<span className="tool-waiting-word">{word}</span>
						{label.slice(word.length)}
					</>
				) : (
					label
				)}
				{decision.kind === 'plan' && decision.title && `: ${decision.title}`}
			</span>
		</>
	)
	const props = {
		className: `tool decision-row ${state}`,
		'data-tool-call-id': toolCallId,
		'data-tool-state': state,
		'data-decision': decision.kind,
	}
	// An answered question needs no line of its own: the card says it, and the line's words name the group.
	if (decision.kind === 'questions' && decision.answered)
		return (
			// biome-ignore lint/a11y/useSemanticElements: a record of answers, not the form fields a fieldset groups
			<div {...props} role="group" aria-label={label}>
				<AnsweredCard items={decision.items} />
			</div>
		)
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
					<PersonText plain text={decision.feedback} />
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
		<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
			<CollapsibleTrigger className="tool-trigger">
				{line}
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
			</CollapsibleTrigger>
			{said}
			<CollapsiblePanel>
				<section className="decision-body decision-plan" aria-label="Plan text" data-prose>
					<div className="decision-plan-head">
						<p className="decision-note">The plan:</p>
						<CopyButton label="Copy plan" text={decision.plan} />
					</div>
					<ScrollBox label="Plan" className="step-scroll" content={decision.plan}>
						<MarkdownContent text={decision.plan} settled diagrams />
					</ScrollBox>
					{decision.clipped && (
						<p className="decision-note">The end of this plan was too long to keep.</p>
					)}
				</section>
			</CollapsiblePanel>
		</Collapsible>
	)
}
