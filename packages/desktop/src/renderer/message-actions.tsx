import { Menu } from '@base-ui/react/menu'
import type { ReactNode } from 'react'
import { CopyButton } from './copy-button.js'
import { EditIcon, GitBranchIcon, RefreshIcon, RewindIcon } from './icons.js'
import './message-actions.css'
import './conversation-actions-menu.css'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

/** A hover tooltip of two lines: what the button is, then one plain sentence on what it does. */
export function ActionTip({ title, description }: { title: string; description?: string }) {
	return (
		<span className="message-action-tip">
			<strong className="message-action-tip-title">{title}</strong>
			{description && <span className="message-action-tip-text">{description}</span>}
		</span>
	)
}

/** One quiet icon button of a message's action row, with its two-line tooltip. */
export function MessageActionButton({
	label,
	description,
	reason,
	pressed,
	onClick,
	children,
	className,
}: {
	label: string
	description?: string
	/** Why the button cannot be used now; it stays visible and says so in its tooltip. */
	reason?: string
	pressed?: boolean
	onClick: () => void
	children: ReactNode
	className?: string
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						size="icon-xs"
						variant="ghost-muted"
						className={className}
						aria-label={label}
						aria-pressed={pressed}
						aria-disabled={reason ? true : undefined}
						onClick={() => {
							if (!reason) onClick()
						}}
					/>
				}
			>
				{children}
			</TooltipTrigger>
			<TooltipPopup>
				<ActionTip title={label} description={reason ?? description} />
			</TooltipPopup>
		</Tooltip>
	)
}

export function ForkMessageAction({
	onFork,
	reason,
	label = 'Fork from here',
	description = 'Starts a new conversation from this point. This one stays as it is.',
}: {
	onFork: () => void
	reason?: string
	label?: string
	description?: string
}) {
	return (
		<MessageActionButton
			label={label}
			description={description}
			reason={reason}
			onClick={onFork}
			className="message-fork-action"
		>
			<GitBranchIcon aria-hidden="true" />
		</MessageActionButton>
	)
}

export function RewindMessageAction({
	onRestore,
	disabled,
	reason,
}: {
	onRestore: (choice: 'code' | 'conversation' | 'both') => void
	disabled: boolean
	/** Why rewinding is unavailable now, shown in the tooltip. */
	reason?: string
}) {
	// A disabled button gets no hover or focus, so its reason would never show: keep it reachable and say why.
	if (disabled)
		return (
			<MessageActionButton
				label="Rewind to here"
				reason={reason ?? 'Not available right now.'}
				onClick={() => {}}
				className="message-rewind-action"
			>
				<RewindIcon aria-hidden="true" />
			</MessageActionButton>
		)
	return (
		<Menu.Root>
			<Tooltip>
				<TooltipTrigger
					render={
						<Menu.Trigger
							render={
								<Button
									size="icon-xs"
									variant="ghost-muted"
									className="message-rewind-action"
									disabled={disabled}
								/>
							}
							aria-label="Rewind to here"
						/>
					}
				>
					<RewindIcon aria-hidden="true" />
				</TooltipTrigger>
				<TooltipPopup>
					<ActionTip
						title="Rewind to here"
						description={
							reason ?? 'Takes the files, the conversation or both back to before this message.'
						}
					/>
				</TooltipPopup>
			</Tooltip>
			<Menu.Portal>
				<Menu.Positioner
					className="conversation-actions-positioner"
					sideOffset={MENU_OFFSET}
					align="end"
					collisionPadding={8}
				>
					<Menu.Popup className="conversation-actions-popup" aria-label="Rewind to this prompt">
						<Menu.Item className="conversation-actions-item" onClick={() => onRestore('code')}>
							Restore code
						</Menu.Item>
						<Menu.Item
							className="conversation-actions-item"
							onClick={() => onRestore('conversation')}
						>
							Restore conversation
						</Menu.Item>
						<Menu.Item className="conversation-actions-item" onClick={() => onRestore('both')}>
							Both
						</Menu.Item>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}

export function EditMessageAction({ onEdit, reason }: { onEdit: () => void; reason?: string }) {
	return (
		<MessageActionButton
			label="Edit message"
			description="Puts this message back in the message box to change and send again."
			reason={reason}
			onClick={onEdit}
			className="message-edit-action"
		>
			<EditIcon aria-hidden="true" />
		</MessageActionButton>
	)
}

/** Settled answer actions share one quiet, stable row. */
export function MessageActions({
	text,
	children,
	onRetry,
	retryLabel = 'Retry',
	showRetryLabel,
	retryTooltip,
	retryDisabled,
	retryText,
	retryUnavailable,
	copyLabel,
	after,
	lead,
	className,
	markdown = true,
	retryFirst,
}: {
	text: string
	children?: ReactNode
	/** Present only on the newest reply once it has settled: asks the same thing again. */
	onRetry?: () => void
	/** The accessible name of the retry button. */
	retryLabel?: string
	showRetryLabel?: boolean
	retryTooltip?: string
	retryDisabled?: boolean
	retryText?: string
	retryUnavailable?: string
	/** The accessible name of the copy icon. */
	copyLabel?: string
	/** Quiet items that follow Copy on the same row and share its baseline. */
	after?: ReactNode
	/** Leads the row, as a settled reply's time does. */
	lead?: ReactNode
	className?: string
	/** The text is a reply's Markdown source (the default); false copies it exactly as given. */
	markdown?: boolean
	/** A stopped reply's row leads with Retry, ahead of Copy; a settled reply's row ends with it. */
	retryFirst?: boolean
}) {
	const retryNode = retryText ? (
		<Button
			size="xs"
			variant="ghost-muted"
			className="message-actions-text"
			disabled={retryDisabled || !!retryUnavailable || !onRetry}
			onClick={onRetry}
		>
			{retryText}
		</Button>
	) : (
		onRetry && (
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							size={showRetryLabel ? 'xs' : 'icon-xs'}
							variant="ghost-muted"
							className={showRetryLabel ? 'message-actions-text' : 'message-retry-button size-6'}
							aria-label={retryLabel}
							disabled={retryDisabled}
							onClick={onRetry}
						/>
					}
				>
					{showRetryLabel ? retryLabel : <RefreshIcon aria-hidden="true" />}
				</TooltipTrigger>
				<TooltipPopup>
					{retryTooltip ?? <ActionTip title="Retry" description="Asks the same thing again." />}
				</TooltipPopup>
			</Tooltip>
		)
	)
	return (
		<div className={className ? `message-actions ${className}` : 'message-actions'}>
			{lead}
			{retryFirst && retryNode}
			<CopyButton text={text} label={copyLabel} markdown={markdown} />
			{children}
			{!retryFirst && retryNode}
			{after}
			{retryUnavailable && <span className="message-actions-text">{retryUnavailable}</span>}
		</div>
	)
}
