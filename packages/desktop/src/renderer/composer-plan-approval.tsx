import { useLayoutEffect, useRef, useState } from 'react'
import {
	type PlanApprovalCard,
	QUESTION_TEXT_MAX,
	type QuestionResponse,
} from '../shared/question-protocol.js'
import { createClickGuard } from './approval-gate.js'
import { useCardDraft } from './card-drafts.js'
import { QUOTE_SHORTENED } from './line-reference.js'
import { MarkdownContent } from './message.js'
import { notify } from './notify.js'
import { planApprovalResponse } from './plan-approval-card-model.js'
import { QuoteSelection } from './quote-selection.js'
import './composer-approval.css'
import './composer-question.css'
import './composer-plan-approval.css'

export function ComposerPlanApproval({
	requestId,
	card,
	onAnswer,
}: {
	requestId: string
	card: PlanApprovalCard
	onAnswer: (response: QuestionResponse) => unknown
}) {
	const [guarding, setGuarding] = useState(true)
	const [feedback, setFeedback] = useCardDraft(requestId, 'feedback', '')
	const guard = useRef<ReturnType<typeof createClickGuard>>(undefined)
	const answering = useRef(false)
	useLayoutEffect(() => {
		const started = createClickGuard(() => setGuarding(false))
		guard.current = started
		return () => {
			started.dispose()
			guard.current = undefined
		}
	}, [])

	async function respond(response: QuestionResponse | undefined) {
		if (!response || answering.current) return
		answering.current = true
		try {
			if ((await onAnswer(response)) === false) answering.current = false
		} catch {
			answering.current = false
		}
	}

	/** A selected passage of the plan goes into what the person says should change. */
	const quote = (passage: string) => {
		const before = feedback.trim() ? `${feedback.trimEnd()}\n` : ''
		const quoted = passage.replace(/^/gm, '> ')
		const room = QUESTION_TEXT_MAX - before.length - 1
		if (quoted.length <= room) return setFeedback(`${before}${quoted}\n`)
		const kept = room - QUOTE_SHORTENED.length
		// A passage is shortened where the person can see it, or not added at all.
		if (kept < 40)
			return notify('There is no room left for that quote. Shorten your feedback first.')
		setFeedback(
			`${before}${quoted
				.slice(0, kept)
				.replace(/[\uD800-\uDBFF]$/, '')
				.trimEnd()}${QUOTE_SHORTENED}\n`,
		)
	}

	return (
		<section
			className="approval-surface question-surface"
			aria-label="Plan approval"
			onKeyDown={(event) => {
				// Esc answers nothing here by itself: a plan is turned down with words, so it goes to the
				// box for them and the reply keeps running.
				if (event.key !== 'Escape') return
				event.preventDefault()
				event.stopPropagation()
				event.currentTarget.querySelector('textarea')?.focus()
			}}
		>
			<QuoteSelection scope=".approval-surface" within=".plan-approval-preview" onQuote={quote} />
			<div className="approval-card">
				<header className="approval-head">
					<h3 className="approval-title">Review {card.name}</h3>
				</header>
				<section
					className="approval-box plan-approval-preview"
					aria-label="Plan text"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: the scroll region takes keyboard focus.
					tabIndex={0}
					data-prose
				>
					<MarkdownContent text={card.plan} settled />
				</section>
				<textarea
					className="question-other"
					rows={2}
					aria-label="What should change in the plan?"
					placeholder="What should change in the plan?"
					maxLength={QUESTION_TEXT_MAX}
					value={feedback}
					onChange={(event) => setFeedback(event.target.value)}
				/>
				<footer className="approval-footer">
					<div className="approval-actions">
						<button
							type="button"
							className="approval-button"
							disabled={!feedback.trim()}
							onClick={() => void respond(planApprovalResponse(card, { feedback }))}
						>
							No, keep planning
						</button>
						{card.modes.map(({ mode, label }) => (
							<button
								key={mode}
								type="button"
								className="approval-button"
								data-tone="accept"
								disabled={guarding}
								onKeyDown={(event) => {
									if (event.repeat && (event.key === 'Enter' || event.key === ' '))
										event.preventDefault()
								}}
								onClick={() =>
									void respond(
										planApprovalResponse(card, {
											mode,
											guarding: guard.current?.active() ?? true,
										}),
									)
								}
							>
								{label}
							</button>
						))}
					</div>
				</footer>
			</div>
		</section>
	)
}
