import { type ReactNode, useId, useState } from 'react'
import type { ChatMessage, DesktopTurnRetry } from '../shared/protocol.js'
import type { FailureAction, FriendlyFailure } from './friendly-errors.js'
import { ArrowRightIcon, InfoIcon, SettingsIcon } from './icons.js'
import { ActionTip, MessageActionButton, MessageActions } from './message-actions.js'
import { MessageTime } from './message.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './turn-recovery.css'

type OtherAction = Exclude<FailureAction, 'try-again'>

const ACTION_LABEL: Record<OtherAction, string> = {
	settings: 'Open model settings',
	continue: 'Continue without this reply',
}

const ACTION_HINT: Record<OtherAction, string> = {
	settings: 'Opens the settings for the model that stopped.',
	continue: 'Keeps the conversation going without this reply.',
}

const ACTION_ICON: Record<OtherAction, ReactNode> = {
	settings: <SettingsIcon aria-hidden="true" />,
	continue: <ArrowRightIcon aria-hidden="true" />,
}

/** The actions a set of failures offers, once each, with Retry only where it can really run. */
export function recoveryActions(
	failures: readonly FriendlyFailure[],
	canRetry: boolean,
): FailureAction[] {
	const out: FailureAction[] = []
	for (const failure of failures)
		for (const action of failure.actions)
			if (!out.includes(action) && (action !== 'try-again' || canRetry)) out.push(action)
	return out
}

/**
 * What identifies one stopped reply: the conversation and the failures it shows. The component
 * stays mounted across conversations, so its Details toggle is keyed on this and starts closed for
 * every failure it has not shown before.
 */
export function recoveryKey(conversationId: string, failures: readonly FriendlyFailure[]): string {
	return JSON.stringify([
		conversationId,
		failures.map((failure) => [failure.text, failure.details]),
	])
}

/**
 * What a stopped reply says and what can be done: plain words first, then the same quiet action
 * row a settled reply ends with. Network failures give the retry button a visible label.
 * Retry appears only when the runtime holds a target it can repeat. A failed reply can also try
 * its saved message again. A paused reply can resume from the checkpoint the runtime supplies.
 */
export function TurnRecovery({
	retry,
	failures = [],
	disabled,
	model,
	time,
	onRetry,
	retrySavedMessage,
	retryUnavailable,
	onAction,
}: {
	retry?: DesktopTurnRetry
	failures?: readonly FriendlyFailure[]
	disabled?: boolean
	/** The model a retry will run on, given only when it is not the one that stopped; the icon then reads "Retry with <model>". */
	model?: string
	/** When the stop was observed; absent when the time is unknown. */
	time?: ChatMessage['time']
	onRetry?: () => void
	retrySavedMessage?: boolean
	retryUnavailable?: string
	onAction?: (action: OtherAction) => void
}) {
	const [open, setOpen] = useState(false)
	const detailsId = useId()
	const canRetry = Boolean(retry && onRetry)
	if (failures.length === 0 && !canRetry) return null
	const actions = recoveryActions(failures, canRetry || !!retrySavedMessage)
	const others = actions.filter((action): action is OtherAction => action !== 'try-again')
	const details = failures.map((failure) => failure.details).filter(Boolean)
	const copyText = [failures.map((failure) => failure.text).join('\n'), ...details]
		.filter(Boolean)
		.join('\n\n')
	const networkFailure = failures.some(
		(failure) =>
			(failure.kind === 'connection' || failure.kind === 'timeout') &&
			failure.actions.includes('try-again'),
	)
	const retryText = networkFailure || retrySavedMessage ? 'Try again' : 'Retry'
	const retryLabel = model ? `${retryText} with ${model}` : retryText
	return (
		<div className="turn-recovery" role={failures.length ? 'alert' : undefined} aria-live="polite">
			{failures.map((failure) => (
				<p key={failure.text} className="turn-recovery-text">
					{failure.kind === 'timeout' ? failure.text.replace(/ Try again\.$/, '') : failure.text}
				</p>
			))}
			{networkFailure && !canRetry && !(retrySavedMessage && !retryUnavailable) && (
				<p className="turn-recovery-text">
					{retry
						? 'This window can’t retry the saved reply.'
						: 'The engine has no saved retry point for this reply.'}{' '}
					When your connection is back, review any work already done before you send your message
					again.
				</p>
			)}
			<MessageActions
				className="message-actions-wrap"
				retryFirst
				text={copyText}
				markdown={false}
				copyLabel="Copy"
				lead={
					time ? (
						<span className="message-actions-time">
							<MessageTime time={time} />
						</span>
					) : undefined
				}
				onRetry={
					canRetry || (retrySavedMessage && actions.includes('try-again')) ? onRetry : undefined
				}
				retryUnavailable={retrySavedMessage ? retryUnavailable : undefined}
				retryLabel={retryLabel}
				retryTooltip={<ActionTip title={retryLabel} description="Ask the same thing again." />}
				retryDisabled={disabled}
				after={
					<>
						{others.map((action) => (
							<MessageActionButton
								key={action}
								label={ACTION_LABEL[action]}
								description={ACTION_HINT[action]}
								onClick={() => onAction?.(action)}
							>
								{ACTION_ICON[action]}
							</MessageActionButton>
						))}
						{details.length > 0 && (
							<Tooltip>
								<TooltipTrigger
									render={
										<Button
											size="icon-xs"
											variant="ghost-muted"
											className="message-details-button size-6"
											aria-label="Details"
											aria-expanded={open}
											aria-controls={detailsId}
											onClick={() => setOpen((value) => !value)}
										/>
									}
								>
									<InfoIcon aria-hidden="true" />
								</TooltipTrigger>
								<TooltipPopup>
									<ActionTip title="Details" description="Show what went wrong." />
								</TooltipPopup>
							</Tooltip>
						)}
					</>
				}
			/>
			{details.length > 0 && (
				<div id={detailsId} className="turn-recovery-details-text" hidden={!open}>
					{details.map((text) => (
						<p key={text}>{text}</p>
					))}
				</div>
			)}
		</div>
	)
}
