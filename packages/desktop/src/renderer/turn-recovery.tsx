import { type ReactNode, useId, useState } from 'react'
import type { ChatMessage, DesktopTurnRetry } from '../shared/protocol.js'
import type { FailureAction, FriendlyFailure } from './friendly-errors.js'
import { ArrowRightIcon, InfoIcon, SettingsIcon, SignInIcon, SwapIcon } from './icons.js'
import { MessageActionButton, MessageActions } from './message-actions.js'
import { MessageTime } from './message.js'
import './turn-recovery.css'

type OtherAction = Exclude<FailureAction, 'try-again'>

const ACTION_LABEL: Record<OtherAction, string> = {
	settings: 'Open model settings',
	continue: 'Continue without this reply',
	model: 'Switch model',
	'sign-in': 'Sign in',
}

const ACTION_HINT: Record<OtherAction, string> = {
	settings: 'Opens the settings for the model that stopped.',
	continue: 'Keeps the conversation going without this reply.',
	model: 'Opens the model list in the message box.',
	'sign-in': 'Opens the settings where you sign in.',
}

const ACTION_ICON: Record<OtherAction, ReactNode> = {
	settings: <SettingsIcon aria-hidden="true" />,
	continue: <ArrowRightIcon aria-hidden="true" />,
	model: <SwapIcon aria-hidden="true" />,
	'sign-in': <SignInIcon aria-hidden="true" />,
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
	failures: failuresIn = [],
	disabled,
	model,
	time,
	onRetry,
	retrySavedMessage,
	retryUnavailable,
	repeatsWork,
	local,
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
	/** Trying again sends the saved message again, and the stopped reply had already done work. */
	repeatsWork?: boolean
	/** The model runs on this computer, so there is no network for its reply to wait for. */
	local?: boolean
	onAction?: (action: OtherAction) => void
}) {
	const [open, setOpen] = useState(false)
	const detailsId = useId()
	const canRetry = Boolean(retry && onRetry)
	let failures = failuresIn
	if (failures.length === 0 && !canRetry) return null
	// With nothing to repeat, the card must not say the message is saved or tell the person to try again.
	if (!canRetry && !retrySavedMessage)
		failures = failures.map((failure) => ({
			...failure,
			text: failure.text.replace(/\s*Your message is saved\.?/i, '').trim(),
		}))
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
	const account = failures.find((failure) => failure.account)?.account
	const retryText = networkFailure ? 'Try again' : 'Retry'
	const retryLabel = model ? `${retryText} with ${model}` : retryText
	return (
		<div
			className="turn-recovery"
			// A failure that can be tried again stands as one card; any other stays plain words.
			data-card={canRetry || retrySavedMessage ? '' : undefined}
			role={failures.length ? 'alert' : undefined}
			aria-live="polite"
		>
			{failures.map((failure, index) => (
				<p
					key={failure.text}
					className="turn-recovery-text"
					data-headline={index === 0 ? '' : undefined}
				>
					{failure.kind === 'timeout' ? failure.text.replace(/ Try again\.$/, '') : failure.text}
				</p>
			))}
			{canRetry && retry?.awaitsNetwork && !local && (
				<p className="turn-recovery-text" data-awaits-network>
					Waiting for the network. If this computer was offline, Namzu continues this reply when it
					reconnects or wakes. Otherwise press {retryText}.
				</p>
			)}
			{networkFailure && !canRetry && !(retrySavedMessage && !retryUnavailable) && (
				<p className="turn-recovery-text">
					{retry
						? 'This window can’t retry the saved reply.'
						: 'The engine has no saved retry point for this reply.'}{' '}
					When your connection is back, review any work already done before you send your message
					again.
				</p>
			)}
			{repeatsWork && actions.includes('try-again') && (
				<p className="turn-recovery-text">
					Trying again sends your message again, so steps already taken may run a second time.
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
				onRetry={canRetry || retrySavedMessage ? onRetry : undefined}
				retryText={retrySavedMessage && actions.includes('try-again') ? 'Try again' : undefined}
				retryUnavailable={retrySavedMessage ? retryUnavailable : undefined}
				retryLabel={retryLabel}
				retryTooltip={retryLabel}
				retryDisabled={disabled}
				after={
					<>
						{others.map((action) => (
							<MessageActionButton
								key={action}
								label={
									action === 'sign-in' && account
										? `Sign in to ${account.label}`
										: ACTION_LABEL[action]
								}
								description={ACTION_HINT[action]}
								onClick={() => onAction?.(action)}
							>
								{ACTION_ICON[action]}
							</MessageActionButton>
						))}
						{details.length > 0 && (
							<MessageActionButton
								label="Details"
								description="Shows what the engine reported."
								expanded={open}
								controls={detailsId}
								onClick={() => setOpen((value) => !value)}
							>
								<InfoIcon aria-hidden="true" />
							</MessageActionButton>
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
