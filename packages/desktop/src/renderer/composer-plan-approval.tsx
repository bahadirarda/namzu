import { Menu } from '@base-ui/react/menu'
import { useLayoutEffect, useRef, useState } from 'react'
import {
	type PlanApprovalCard,
	QUESTION_TEXT_MAX,
	type QuestionResponse,
} from '../shared/question-protocol.js'
import { createClickGuard } from './approval-gate.js'
import { useCardDraft } from './card-drafts.js'
import { ChevronDownIcon } from './icons.js'
import { QUOTE_SHORTENED } from './line-reference.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { MarkdownContent } from './message.js'
import { notify } from './notify.js'
import { planApprovalResponse } from './plan-approval-card-model.js'
import { QuoteSelection } from './quote-selection.js'
import { FLOATING_PADDING } from './ui/floating.js'
import './conversation-actions-menu.css'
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

	/** Saying yes waits for the guard, as on every card. */
	const approve = (mode: PlanApprovalCard['modes'][number]['mode']) =>
		void respond(planApprovalResponse(card, { mode, guarding: guard.current?.active() ?? true }))
	// The first way to go on is the button; the others are in the menu beside it.
	const [first, ...others] = card.modes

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
			// A held key answers once: its repeats would open the menu and then pick from it. Caught
			// here on the way down, so neither a button nor a menu item hears them.
			onKeyDownCapture={(event) => {
				if (!event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return
				if (!(event.target as Element).closest('button, [role="menuitem"]')) return
				event.preventDefault()
				event.stopPropagation()
			}}
			onKeyDown={(event) => {
				// Esc answers nothing here by itself: a plan is turned down with words, so it goes to the
				// box for them and the reply keeps running.
				// The menu draws in a portal but its events still bubble here; its own keys are its own.
				if (event.key !== 'Escape' || !event.currentTarget.contains(event.target as Node)) return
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
					<MarkdownContent text={card.plan} settled diagrams="with-source" />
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
						{first && (
							<div
								className={others.length > 0 ? 'approval-split plan-approval-split' : 'contents'}
							>
								<button
									type="button"
									className={
										others.length > 0 ? 'approval-button approval-split-label' : 'approval-button'
									}
									data-tone="accept"
									disabled={guarding}
									onClick={() => approve(first.mode)}
								>
									{first.label}
								</button>
								{others.length > 0 && (
									<>
										<span className="approval-split-divider" aria-hidden="true" />
										<Menu.Root>
											<Menu.Trigger
												className="approval-button approval-split-more"
												data-tone="accept"
												aria-label="More ways to continue"
												title="More ways to continue"
												disabled={guarding}
											>
												<ChevronDownIcon aria-hidden="true" />
											</Menu.Trigger>
											<Menu.Portal>
												<Menu.Positioner
													collisionPadding={FLOATING_PADDING}
													className="conversation-actions-positioner"
													sideOffset={MENU_OFFSET}
													align="end"
												>
													<Menu.Popup
														className="conversation-actions-popup approval-menu"
														aria-label="More ways to continue"
													>
														{others.map(({ mode, label }) => (
															<Menu.Item
																key={mode}
																className="conversation-actions-item"
																onClick={() => approve(mode)}
															>
																<span className="conversation-actions-label">{label}</span>
															</Menu.Item>
														))}
													</Menu.Popup>
												</Menu.Positioner>
											</Menu.Portal>
										</Menu.Root>
									</>
								)}
							</div>
						)}
					</div>
				</footer>
			</div>
		</section>
	)
}
