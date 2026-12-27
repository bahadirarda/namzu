import { type ReactNode, useId, useState } from 'react'
import type { ChatMessage, DesktopTurnRetry } from '../shared/protocol.js'
import type { FailureAction, FriendlyFailure } from './friendly-errors.js'
import {
	ArrowRightIcon,
	InfoIcon,
	SettingsIcon,
	SignInIcon,
	SwapIcon,
	TriangleAlertIcon,
} from './icons.js'
import { ActionTip, MessageActionButton, MessageActions } from './message-actions.js'
import { MessageTime } from './message.js'
import './turn-recovery.css'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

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
 * The action that gets the conversation out of a failure, drawn in words. A reply that cannot be
 * repeated has to be closed before anything else helps; otherwise the failure lists it first.
 */
export function mainAction(
	actions: readonly FailureAction[],
	canRetry: boolean,
): FailureAction | undefined {
	if (actions.includes('continue')) return 'continue'
	return actions[0] ?? (canRetry ? 'try-again' : undefined)
}

/** The one action of a failed reply's row that is a button with words; the others stay icons. */
function WordedAction({
	label,
	hint,
	reason,
	disabled,
	mayBeCut,
	onClick,
}: {
	label: string
	/** The label names a model, which a narrow pane cuts short: its tooltip then says it whole. */
	mayBeCut?: boolean
	hint?: string
	/** Why the action cannot be used now; the button stays and its tooltip says so. */
	reason?: string
	disabled?: boolean
	onClick: () => void
}) {
	const shared = {
		size: 'xs',
		variant: 'outline',
		className: 'turn-recovery-main',
		'aria-label': label,
		disabled,
		'aria-disabled': reason ? true : undefined,
		onClick: () => {
			if (!reason) onClick()
		},
	} as const
	// The words stand in an element of their own, so the end of a long one is cut and not both.
	const words = <span className="turn-recovery-main-words">{label}</span>
	// With nothing more to say than the words on it, it needs no tooltip.
	if (!hint && !reason && !mayBeCut) return <Button {...shared}>{words}</Button>
	return (
		<Tooltip>
			<TooltipTrigger render={<Button {...shared} />}>{words}</TooltipTrigger>
			<TooltipPopup>
				<ActionTip title={label} description={reason ?? hint} />
			</TooltipPopup>
		</Tooltip>
	)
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
 * What a stopped reply says and what can be done: a quiet mark and plain words first, then the same
 * action row a settled reply ends with, where the one action that gets past the failure is a button
 * with words and the rest are icons.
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
	past,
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
	/** A later message followed this reply: its way out is gone, so it offers no action on it again. */
	past?: boolean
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
	const main = past ? undefined : mainAction(actions, canRetry)
	const others = actions.filter(
		(action): action is OtherAction => action !== 'try-again' && action !== main,
	)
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
	// A saved message is sent again under one name, and says why when it cannot be.
	const savedRetry = Boolean(retrySavedMessage) && actions.includes('try-again')
	const savedReason = savedRetry
		? (retryUnavailable ??
			(disabled ? 'Wait for this conversation’s active work to finish.' : undefined) ??
			(onRetry ? undefined : 'Try again isn’t available for this reply.'))
		: undefined
	const otherLabel = (action: OtherAction): string =>
		action === 'sign-in' && account ? `Sign in to ${account.label}` : ACTION_LABEL[action]
	const worded =
		main === undefined ? null : main === 'try-again' ? (
			savedRetry ? (
				<WordedAction
					label="Try again"
					hint="Sends your saved message again."
					reason={savedReason}
					onClick={() => onRetry?.()}
				/>
			) : (
				<WordedAction
					label={retryLabel}
					mayBeCut={Boolean(model)}
					disabled={disabled}
					onClick={() => onRetry?.()}
				/>
			)
		) : (
			<WordedAction
				label={otherLabel(main)}
				hint={ACTION_HINT[main]}
				onClick={() => onAction?.(main)}
			/>
		)
	// A notice that something is still under way is not a failure, and carries no mark: the busy
	// ones, and Namzu restarting its engine or renaming the project, which ask nothing of anyone.
	const failed = failures.some(
		(failure) =>
			failure.kind !== 'busy' &&
			!(failure.kind === 'lost-connection' && failure.actions.length === 0),
	)
	// Only the latest failed reply can be tried again, so an earlier one draws no button for it.
	const retryIcon = !past && main !== 'try-again' && (canRetry || retrySavedMessage)
	return (
		<div
			className="turn-recovery"
			// A failure that can be tried again stands as one card; any other stays plain words.
			data-card={canRetry || retrySavedMessage ? '' : undefined}
			data-failed={failed ? '' : undefined}
		>
			{failed && <TriangleAlertIcon aria-hidden="true" className="turn-recovery-mark" />}
			{/* The alert is the words alone: the time and the buttons beside them are not news. */}
			<div
				className="turn-recovery-words"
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
						Waiting for the network. If this computer was offline, Namzu continues this reply when
						it reconnects or wakes. Otherwise press {retryText}.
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
			</div>
			<MessageActions
				className="message-actions-wrap"
				// The worded action follows Copy, ahead of any icon.
				retryFirst={main === undefined || main === 'try-again'}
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
				onRetry={retryIcon ? onRetry : undefined}
				retryText={retryIcon && savedRetry ? 'Try again' : undefined}
				retryUnavailable={retryIcon && savedRetry ? retryUnavailable : undefined}
				retryLabel={retryLabel}
				retryTooltip={retryLabel}
				retryDisabled={disabled}
				after={
					<>
						{others.map((action) => (
							<MessageActionButton
								key={action}
								label={otherLabel(action)}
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
			>
				{worded}
			</MessageActions>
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
