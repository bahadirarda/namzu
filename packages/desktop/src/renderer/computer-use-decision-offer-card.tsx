import { useId } from 'react'
import type {
	ComputerUseDecisionOfferController,
	OfferStage,
} from './computer-use-decision-offer-controller.js'
import {
	OFFER_KEEPS_WORKING,
	OFFER_LIMIT,
	OFFER_TEXT,
	OFFER_TITLE,
	SUBSCRIPTION_KEEPS_WORKING,
	SUBSCRIPTION_OFFER_TEXT,
	SUBSCRIPTION_OFFER_TITLE,
} from './computer-use-decision-offer-model.js'
import { MonitorIcon } from './icons.js'
import type { SetupChatController, SetupChatState } from './setup-chat-controller.js'
import { SetupChatStatus } from './setup-chat-status.js'
import './composer-approval.css'
import './computer-use-decision-offer-card.css'

/** The card's title while the job runs: the conversation's own title. */
const SETUP_CARD_TITLE = 'Set up the local decision model'

/**
 * The offer to set up a faster decision model, a card above the message box at the first
 * computer-use step. Yes checks this computer; a download needs a second yes that names the size.
 * Computer use itself carries on while the card is open.
 */
export function ComputerUseDecisionOfferCard({
	stage,
	controller,
	onOpenSettings,
	setup,
}: {
	stage: OfferStage
	controller: ComputerUseDecisionOfferController
	onOpenSettings: () => void
	/** "Set it up for me": once started, its line and buttons take the card's place. */
	setup?: { state: SetupChatState; controller: SetupChatController }
}) {
	const textId = useId()
	if (setup && setup.state.kind !== 'idle')
		return (
			<section
				className="approval-surface offer-surface"
				aria-label="Faster decision model"
				data-testid="decision-offer-card"
				data-stage="setup"
				onKeyDown={(event) => {
					if (event.defaultPrevented || event.key !== 'Escape') return
					if (
						setup.state.kind === 'done' ||
						setup.state.kind === 'failed' ||
						setup.state.kind === 'found'
					) {
						event.preventDefault()
						setup.controller.dismiss()
					}
				}}
			>
				<div className="approval-card offer-card" data-kind="decision-offer">
					<header className="approval-head">
						<MonitorIcon aria-hidden="true" className="approval-head-icon" />
						<h3 className="approval-title">{SETUP_CARD_TITLE}</h3>
					</header>
					<SetupChatStatus
						plain
						state={setup.state}
						controller={setup.controller}
						onUseApi={onOpenSettings}
					/>
				</div>
			</section>
		)
	if (stage.kind === 'hidden') return null
	const plan = stage.kind === 'plan' ? stage.plan : undefined
	return (
		<section
			className="approval-surface offer-surface"
			aria-label="Faster decision model"
			data-testid="decision-offer-card"
			data-stage={stage.kind}
			onKeyDown={(event) => {
				if (event.defaultPrevented) return
				if (event.key === 'Escape' && stage.kind !== 'working' && stage.kind !== 'checking') {
					event.preventDefault()
					void (stage.kind === 'done' ? controller.dismissDone() : controller.close())
				}
			}}
		>
			<div className="approval-card offer-card" data-kind="decision-offer">
				<header className="approval-head">
					<MonitorIcon aria-hidden="true" className="approval-head-icon" />
					<h3 className="approval-title">
						{stage.kind === 'ask' && stage.subscription ? SUBSCRIPTION_OFFER_TITLE : OFFER_TITLE}
					</h3>
				</header>
				{stage.kind === 'ask' && (
					<>
						<p className="offer-text" id={textId}>
							{stage.subscription ? SUBSCRIPTION_OFFER_TEXT : OFFER_TEXT}
						</p>
						{stage.subscription?.privacy && (
							<p className="offer-note" data-testid="decision-offer-privacy">
								{stage.subscription.privacy}
							</p>
						)}
						<p className="offer-note">
							{stage.subscription ? SUBSCRIPTION_KEEPS_WORKING : OFFER_KEEPS_WORKING}
						</p>
						<footer className="approval-footer offer-footer">
							<button
								type="button"
								className="offer-link"
								data-action="never"
								aria-describedby={textId}
								onClick={() => void controller.never()}
							>
								Don't ask again
							</button>
							<div className="approval-actions offer-actions">
								<button
									type="button"
									className="approval-button"
									data-action="later"
									aria-describedby={textId}
									onClick={() => void controller.notNow()}
								>
									Not now
								</button>
								{stage.setup && (
									<button
										type="button"
										className="approval-button"
										data-action="setup"
										aria-describedby={textId}
										onClick={() => void controller.setUp(stage.setup as string)}
									>
										Set it up for me
									</button>
								)}
								{stage.subscription ? (
									<>
										<button
											type="button"
											className="approval-button"
											data-action="yes"
											aria-describedby={textId}
											onClick={() => void controller.yes()}
										>
											On this computer instead
										</button>
										<button
											type="button"
											className="approval-button"
											data-action="yes-subscription"
											data-tone="accept"
											aria-describedby={textId}
											onClick={() => void controller.useSubscription()}
										>
											Yes
										</button>
									</>
								) : (
									<button
										type="button"
										className="approval-button"
										data-action="yes"
										data-tone="accept"
										aria-describedby={textId}
										onClick={() => void controller.yes()}
									>
										Yes, check this computer
									</button>
								)}
							</div>
						</footer>
					</>
				)}
				{(stage.kind === 'checking' || stage.kind === 'working') && (
					<output className="offer-text">
						{stage.kind === 'checking' ? 'Checking this computer…' : stage.text}
					</output>
				)}
				{stage.kind === 'working' && /Downloading/.test(stage.text) && (
					<footer className="approval-footer offer-footer">
						<div className="approval-actions offer-actions">
							<button
								type="button"
								className="approval-button"
								data-action="cancel"
								onClick={() => void controller.close()}
							>
								Stop the download
							</button>
						</div>
					</footer>
				)}
				{plan && (
					<>
						{'machine' in plan && plan.machine && (
							<p className="offer-machine" data-testid="decision-offer-machine">
								This computer: {plan.machine}
							</p>
						)}
						{plan.kind === 'connected' && <p className="offer-text">{plan.text}</p>}
						{plan.kind === 'api' && <p className="offer-text">{plan.text}</p>}
						{plan.kind === 'server' && <p className="offer-text">{plan.text}</p>}
						{plan.kind === 'use' && (
							<>
								<p className="offer-text">
									{plan.model.label} is already on this computer ({plan.model.sizeNote}). Use it?
								</p>
								<p className="offer-note">{OFFER_LIMIT}</p>
							</>
						)}
						{plan.kind === 'get' && (
							<>
								<p className="offer-text">{plan.question}</p>
								<p className="offer-note">{OFFER_LIMIT}</p>
							</>
						)}
						<footer className="approval-footer offer-footer">
							{plan.kind === 'api' || plan.kind === 'server' ? (
								<div className="approval-actions offer-actions">
									<button
										type="button"
										className="approval-button"
										data-action="close"
										onClick={() => void controller.close()}
									>
										Close
									</button>
									{plan.kind === 'server' && plan.setup && (
										<button
											type="button"
											className="approval-button"
											data-action="setup"
											onClick={() => void controller.setUp(plan.setup as string)}
										>
											Set it up for me
										</button>
									)}
									<button
										type="button"
										className="approval-button"
										data-action="settings"
										data-tone="accept"
										onClick={() => {
											void controller.close()
											onOpenSettings()
										}}
									>
										Open Settings
									</button>
								</div>
							) : plan.kind === 'connected' ? (
								<div className="approval-actions offer-actions">
									<button
										type="button"
										className="approval-button"
										data-action="close"
										onClick={() => controller.dismissDone()}
									>
										Close
									</button>
								</div>
							) : (
								<div className="approval-actions offer-actions">
									<button
										type="button"
										className="approval-button"
										data-action="close"
										onClick={() => void controller.close()}
									>
										Not now
									</button>
									<button
										type="button"
										className="approval-button"
										data-action="confirm"
										data-tone="accept"
										onClick={() => void controller.confirm()}
									>
										{plan.kind === 'get'
											? `Download ${plan.model.label}`
											: `Use ${plan.model.label}`}
									</button>
								</div>
							)}
						</footer>
					</>
				)}
				{stage.kind === 'done' && (
					<>
						<output className="offer-text" data-ok={stage.ok}>
							{stage.text}
						</output>
						<footer className="approval-footer offer-footer">
							<div className="approval-actions offer-actions">
								<button
									type="button"
									className="approval-button"
									data-action="close"
									onClick={() => controller.dismissDone()}
								>
									Close
								</button>
							</div>
						</footer>
					</>
				)}
			</div>
		</section>
	)
}
