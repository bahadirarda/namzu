import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
	type BackgroundWorkStatus,
	freshBackgroundWorkStatus,
} from '../shared/background-work-protocol.js'
import { conversationThreadGlyph } from '../shared/conversation-status.js'
import type { ThreadState } from '../shared/projection.js'
import type { ConversationView, ProjectGitView, ProjectView } from '../shared/protocol.js'
import { ConversationActionsMenu, ConversationContextMenu } from './conversation-actions-menu.js'
import {
	type ConversationActionId,
	type ConversationActionInput,
	archiveBlockedReason,
} from './conversation-actions.js'
import {
	ArchiveIcon,
	ClockIcon,
	LoaderCircleIcon,
	MoreHorizontalIcon,
	PinIcon,
	QuestionCircleIcon,
	ShieldQuestionIcon,
	TerminalIcon,
	WorktreeIcon,
} from './icons.js'
import { cn } from './lib/utils.js'
import { ROW_TITLE_CHARS, shortenTitle } from './short-title.js'
import { createHoverIntent, relativeAge } from './sidebar-hover-card.js'
import { useStatusMarks } from './status-marks.js'
import { ThreadHoverCard } from './thread-hover-card.js'
import { Button } from './ui/button.js'
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from './ui/preview-card.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './thread-card.css'

/** What a sidebar row can do besides open: the hover buttons and the menu, also on right-click. */
export interface ThreadRowActions {
	mac: boolean
	input: (view: ConversationView) => ConversationActionInput
	run: (id: ConversationActionId, view: ConversationView, trigger: HTMLElement | null) => void
	/** Absent when the host cannot archive; the hover button is then not offered. */
	archive?: (view: ConversationView, trigger: HTMLElement | null) => void
	/** Absent when the host cannot pin. Used by the selection bar; a row pins from its menu. */
	pin?: (view: ConversationView) => void
	loadGit?: (projectId: string) => Promise<ProjectGitView | null>
}

/** A project name this short is always shown whole; a longer one gives way to the conversation's name. */
const SHORT_PROJECT_LABEL = 10

// While any row's menu is open no other row opens a card beside it.
let menusOpen = 0

export function ThreadCard({
	conversation,
	project,
	thread,
	backgroundWork,
	active,
	onClick,
	rowActions,
	projectLabel,
	checkbox,
	unread = false,
}: {
	conversation: ConversationView
	project: ProjectView
	thread?: ThreadState
	backgroundWork?: BackgroundWorkStatus
	active: boolean
	onClick: () => void
	rowActions?: ThreadRowActions
	/** The project's name, shown after the title where rows from several projects share a list. */
	projectLabel?: string
	checkbox?: React.ReactNode
	/** A turn finished here while no window showed this conversation. */
	unread?: boolean
}) {
	const statusId = useId()
	// A button's tooltip opens beside the row, off the group's outer edge: above or below it would
	// sit on the neighbouring rows' titles and buttons, and left of it on the other button.
	const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null)
	const actionTip = { anchor: actionsEl, side: 'right' as const, sideOffset: 8 }
	const rowButton = useRef<HTMLButtonElement>(null)
	const time = relativeAge(conversation.updatedAt, Date.now())
	const [cardOpen, setCardOpen] = useState(false)
	const [menuOpen, setMenuOpen] = useState(false)
	const intent = useMemo(
		() =>
			createHoverIntent({
				onOpen: () => setCardOpen(true),
				onClose: () => setCardOpen(false),
			}),
		[],
	)
	useEffect(() => () => intent.cancel(), [intent])
	// A row can leave its list with a menu open (a filter drops it); that menu no longer counts.
	const holdsMenu = useRef(false)
	useEffect(
		() => () => {
			if (holdsMenu.current) menusOpen = Math.max(0, menusOpen - 1)
			holdsMenu.current = false
		},
		[],
	)
	useEffect(() => {
		if (!cardOpen) return
		const close = () => intent.cancel()
		window.addEventListener('scroll', close, true)
		window.addEventListener('blur', close)
		return () => {
			window.removeEventListener('scroll', close, true)
			window.removeEventListener('blur', close)
		}
	}, [cardOpen, intent])
	const work =
		conversation.palId || (conversation.harness && conversation.harness !== 'namzu')
			? { state: 'unavailable' as const }
			: freshBackgroundWorkStatus(backgroundWork)
	const workText =
		work.state === 'known' && (work.runningCount > 0 || work.needsAttention)
			? work.runningCount > 0
				? `${work.runningCount} ${work.runningCount === 1 ? 'process' : 'processes'} running in background${work.needsAttention ? '; background work needs attention' : ''}`
				: 'Background work needs attention'
			: undefined
	// The row's one mark. Main decides what is unread, so a conversation being looked at never is.
	// With the setting off the row shows no mark; nothing else about it changes.
	const marksOn = useStatusMarks()
	const glyph = conversationThreadGlyph(marksOn ? thread : undefined, marksOn && unread)
	const threadStatus = glyph.kind === 'idle' ? undefined : glyph.label
	const archiveReason = archiveBlockedReason({
		running: !!thread?.running,
		permissions: thread?.permissions.length ?? 0,
		backgroundRunning: work.state === 'known' ? work.runningCount : 0,
	})
	const status =
		[
			conversation.pinned ? 'Pinned' : undefined,
			conversation.scheduled ? 'Scheduled run' : undefined,
			conversation.worktree ? 'Worktree' : undefined,
			threadStatus,
			workText,
		]
			.filter(Boolean)
			.join('; ') || undefined
	// While selecting, the row holds its checkbox and no buttons.
	const actions = checkbox ? undefined : rowActions
	const archiveButton = actions?.archive
	const onMenuOpenChange = (open: boolean) => {
		if (open !== holdsMenu.current) menusOpen = Math.max(0, menusOpen + (open ? 1 : -1))
		holdsMenu.current = open
		setMenuOpen(open)
		if (open) intent.cancel()
	}
	const rowProps = {
		'data-thread-item': true,
		'data-session-id': conversation.id,
		'data-sidebar-key': `conversation:${conversation.id}`,
		className:
			'sidebar-thread-item relative list-none [content-visibility:auto] [contain-intrinsic-size:auto_var(--frame-thread-height)]',
		'data-removable': actions ? true : undefined,
		'data-action-count': actions ? (archiveButton ? 2 : 1) : undefined,
		'data-menu-open': menuOpen || undefined,
		'data-status': glyph.kind === 'idle' ? undefined : glyph.kind,
		onPointerEnter: (event: React.PointerEvent) => {
			if (event.pointerType === 'touch' || menusOpen > 0) return
			intent.enter()
		},
		onPointerLeave: () => intent.cancel(),
		onPointerDown: () => intent.cancel(),
		onDragStart: () => intent.cancel(),
	}
	const rowChildren = (
		<>
			{checkbox}
			<PreviewCard open={cardOpen && !menuOpen} onOpenChange={() => {}}>
				<PreviewCardTrigger
					render={
						<button
							type="button"
							ref={rowButton}
							aria-label={conversation.title}
							aria-describedby={status ? statusId : undefined}
							aria-current={active ? 'page' : undefined}
							onClick={onClick}
							className={cn(
								'group/sidebar-row sidebar-conversation-button relative w-full overflow-hidden rounded-md text-left outline-hidden select-none focus-visible:bg-(--focus-tint)!',
								active
									? 'bg-sidebar-row-active text-sidebar-foreground'
									: 'bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover',
							)}
						/>
					}
				>
					{status && (
						<span id={statusId} className="sr-only">
							{status}
						</span>
					)}
					<div className="conversation-row">
						{glyph.kind !== 'idle' && (
							<span className="conversation-row-mark">
								{glyph.kind === 'permission' ? (
									<ShieldQuestionIcon
										className="size-3.5 text-warning-foreground"
										aria-label={glyph.label}
									/>
								) : glyph.kind === 'question' ? (
									<QuestionCircleIcon
										className="size-3.5 text-warning-foreground"
										aria-label={glyph.label}
									/>
								) : glyph.kind === 'running' ? (
									<LoaderCircleIcon
										className="thread-running-indicator"
										role="img"
										aria-label={glyph.label}
										aria-hidden={false}
									/>
								) : glyph.kind === 'error' ? (
									<span className="connection-dot error" role="img" aria-label={glyph.label} />
								) : (
									<span className="thread-unread-dot" role="img" aria-label={glyph.label} />
								)}
							</span>
						)}
						<span className="conversation-row-title" dir="auto" title={conversation.title}>
							{shortenTitle(conversation.title, ROW_TITLE_CHARS)}
						</span>
						{projectLabel && (
							<span
								className="conversation-row-project"
								dir="auto"
								data-short={projectLabel.length <= SHORT_PROJECT_LABEL || undefined}
								title={projectLabel}
							>
								{projectLabel}
							</span>
						)}
						{conversation.scheduled && (
							<ClockIcon className="conversation-row-scheduled" aria-hidden="true" />
						)}
						{conversation.worktree && (
							<span className="conversation-row-worktree" title="Works in its own Git worktree.">
								<WorktreeIcon aria-hidden="true" />
							</span>
						)}
						{conversation.pinned && <PinIcon className="conversation-row-pin" aria-hidden="true" />}
						<span className="conversation-row-state">
							{workText && work.state === 'known' && (
								<span
									className="thread-background-work"
									data-background-work={work.needsAttention ? 'attention' : 'running'}
									aria-hidden="true"
								>
									{work.needsAttention ? '!' : <TerminalIcon />}
								</span>
							)}
							{/* A row with hover buttons never has room to show an age; its hover card does. */}
							{glyph.kind === 'idle' && !actions && !checkbox ? (
								<span className="conversation-age">{time}</span>
							) : null}
						</span>
					</div>
				</PreviewCardTrigger>
				<PreviewCardPopup
					// Below the row, inside the sidebar: beside it the card would cover the transcript.
					side="bottom"
					align="start"
					sideOffset={4}
					positionerClassName="pointer-events-none"
				>
					<ThreadHoverCard
						conversation={conversation}
						project={project}
						messages={thread?.messages}
						loadGit={rowActions?.loadGit}
					/>
				</PreviewCardPopup>
			</PreviewCard>
			{actions && (
				<div
					ref={setActionsEl}
					className="sidebar-thread-actions"
					onPointerEnter={() => intent.cancel()}
					// A right-click inside the open menu is not one on the row.
					onContextMenu={(event) => {
						if (event.currentTarget.contains(event.target as Node)) return
						event.preventDefault()
						event.stopPropagation()
					}}
				>
					<ConversationActionsMenu
						input={() => actions.input(conversation)}
						mac={actions.mac}
						label={`${conversation.title} actions`}
						restoreFocus={() => rowButton.current}
						onOpenChange={onMenuOpenChange}
						onAction={(id) => actions.run(id, conversation, rowButton.current)}
						trigger={
							<Button
								variant="ghost-muted"
								size="icon-xs"
								className="sidebar-thread-action"
								aria-label="More options"
							>
								<MoreHorizontalIcon aria-hidden="true" />
							</Button>
						}
					/>
					{archiveButton && (
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										variant="ghost-muted"
										size="icon-xs"
										className="sidebar-thread-action"
										aria-label="Archive"
										aria-disabled={archiveReason ? true : undefined}
										onClick={(event) => {
											if (archiveReason) return
											archiveButton(conversation, event.currentTarget)
										}}
									/>
								}
							>
								<ArchiveIcon aria-hidden="true" />
							</TooltipTrigger>
							<TooltipPopup {...actionTip}>{archiveReason ?? 'Archive'}</TooltipPopup>
						</Tooltip>
					)}
				</div>
			)}
		</>
	)
	if (!rowActions) return <li {...rowProps}>{rowChildren}</li>
	return (
		<ConversationContextMenu
			getInput={() => rowActions.input(conversation)}
			mac={rowActions.mac}
			label={`${conversation.title} actions`}
			render={<li {...rowProps} />}
			restoreFocus={() => rowButton.current}
			onOpenChange={onMenuOpenChange}
			onAction={(id) => rowActions.run(id, conversation, rowButton.current)}
		>
			{rowChildren}
		</ConversationContextMenu>
	)
}
