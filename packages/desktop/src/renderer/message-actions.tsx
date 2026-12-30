import { Menu } from '@base-ui/react/menu'
import type { Citation } from '@namzu/sdk'
import { Quote } from 'lucide-react'
import { type ReactNode, useContext } from 'react'
import { copyWithCitations, replySources } from './citation-model.js'
import { CopyButton, copyPlainText } from './copy-button.js'
import { WholeTextContext } from './earlier-messages.js'
import { EditIcon, GitBranchIcon, RefreshIcon, RewindIcon } from './icons.js'
import './message-actions.css'
import './conversation-actions-menu.css'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button, InlineButton } from './ui/button.js'
import { floatingPadding } from './ui/floating.js'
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
	expanded,
	controls,
	onClick,
	children,
	className,
}: {
	label: string
	description?: string
	/** Why the button cannot be used now; it stays visible and says so in its tooltip. */
	reason?: string
	pressed?: boolean
	/** For a button that opens a region: whether it is open, and the region's id. */
	expanded?: boolean
	controls?: string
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
						aria-expanded={expanded}
						aria-controls={controls}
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
	conversationReason,
}: {
	onRestore: (choice: 'code' | 'conversation' | 'both') => void
	disabled: boolean
	/** Why rewinding is unavailable now, shown in the tooltip. */
	reason?: string
	/** Why the conversation can't go back to this message, though its files still can. */
	conversationReason?: string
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
							reason ??
							conversationReason ??
							'Takes the files, the conversation or both back to before this message.'
						}
					/>
				</TooltipPopup>
			</Tooltip>
			<Menu.Portal>
				<Menu.Positioner
					className="conversation-actions-positioner"
					sideOffset={MENU_OFFSET}
					align="end"
					collisionPadding={floatingPadding(8)}
				>
					<Menu.Popup className="conversation-actions-popup" aria-label="Rewind to this prompt">
						<Menu.Item className="conversation-actions-item" onClick={() => onRestore('code')}>
							Restore code
						</Menu.Item>
						{/* What can't work is left out; the tooltip says why. */}
						{conversationReason ? null : (
							<>
								<Menu.Item
									className="conversation-actions-item"
									onClick={() => onRestore('conversation')}
								>
									Restore conversation
								</Menu.Item>
								<Menu.Item className="conversation-actions-item" onClick={() => onRestore('both')}>
									Both
								</Menu.Item>
							</>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}

export function EditMessageAction({
	onEdit,
	reason,
	replaces = false,
}: {
	onEdit: () => void
	reason?: string
	/** Sending the changed message takes the place of this one. */
	replaces?: boolean
}) {
	return (
		<MessageActionButton
			label="Edit message"
			description={
				replaces
					? 'Changes this message where it is. Sending replaces it and its reply.'
					: 'Puts this message back in the message box to change and send again.'
			}
			reason={reason}
			onClick={onEdit}
			className="message-edit-action"
		>
			<EditIcon aria-hidden="true" />
		</MessageActionButton>
	)
}

/** Writes the whole of a message of which only the start is held here. */
export function wholeWriter(read: (messageId: string) => Promise<string>, messageId: string) {
	return async () => copyPlainText(await read(messageId))
}

/**
 * Copy under a message of the person's, in every conversation: it needs words to copy and nothing
 * else. A message of attachments alone has none. One of which only the start is shown is read in
 * full first, so what is copied is all of it.
 */
export function PromptCopy({
	text,
	cut,
}: {
	text: string
	/** The message's id when the text held here is only its start. */
	cut?: string
}) {
	const read = useContext(WholeTextContext)
	if (!text.trim()) return null
	return (
		<CopyButton
			text={text}
			label="Copy message"
			{...(cut && read ? { writeText: wholeWriter(read, cut) } : undefined)}
		/>
	)
}

/** The same edit, in words, beside the line that says a reply was stopped before it began. */
export function StoppedEditLink({ onEdit, reason }: { onEdit: () => void; reason?: string }) {
	// With nothing more to say than its words, it needs no tooltip.
	if (!reason)
		return (
			<InlineButton tone="muted" onClick={onEdit}>
				Edit message
			</InlineButton>
		)
	return (
		<Tooltip>
			<TooltipTrigger render={<InlineButton tone="muted" aria-disabled />}>
				Edit message
			</TooltipTrigger>
			<TooltipPopup>
				<ActionTip title="Edit message" description={reason} />
			</TooltipPopup>
		</Tooltip>
	)
}

/** Settled answer actions share one quiet, stable row. */
export function MessageActions({
	text,
	children,
	onRetry,
	retryLabel = 'Retry',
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
	citations,
}: {
	text: string
	children?: ReactNode
	/** Present only on the newest reply once it has settled: asks the same thing again. */
	onRetry?: () => void
	/** The accessible name of the retry button. */
	retryLabel?: string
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
	/** A stopped reply's row puts Retry right after Copy; a settled reply's row ends with it. */
	retryFirst?: boolean
	/** The sources the reply rests on; with any, the row also offers to copy the reply with them. */
	citations?: readonly Citation[]
}) {
	// A failed reply's Try again is an icon like the rest of the row; when it cannot run, it stays
	// visible and its tooltip says why, so no loose sentence sits beside the row.
	const retryReason = retryText
		? (retryUnavailable ??
			(retryDisabled ? 'Wait for this conversation’s active work to finish.' : undefined) ??
			(onRetry ? undefined : 'Try again isn’t available for this reply.'))
		: undefined
	const retryNode = retryText ? (
		<MessageActionButton
			label={retryText}
			description="Goes on from where the reply stopped."
			reason={retryReason}
			onClick={() => onRetry?.()}
			className="message-retry-button size-6"
		>
			<RefreshIcon aria-hidden="true" />
		</MessageActionButton>
	) : (
		onRetry && (
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							size="icon-xs"
							variant="ghost-muted"
							className="message-retry-button size-6"
							aria-label={retryLabel}
							disabled={retryDisabled}
							onClick={onRetry}
						/>
					}
				>
					<RefreshIcon aria-hidden="true" />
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
			<CopyButton text={text} label={copyLabel} markdown={markdown} />
			{citations && replySources(citations).length > 0 && (
				<CopyButton
					text={copyWithCitations(text, citations)}
					label="Copy with citations"
					description="Copies the reply with a numbered list of its sources."
					className="message-copy-sources-action"
					markdown={markdown}
					idleIcon={<Quote aria-hidden="true" />}
				/>
			)}
			{retryFirst && retryNode}
			{children}
			{!retryFirst && retryNode}
			{after}
		</div>
	)
}
