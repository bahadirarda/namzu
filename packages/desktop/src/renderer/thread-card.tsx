import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
	type BackgroundWorkStatus,
	freshBackgroundWorkStatus,
} from '../shared/background-work-protocol.js'
import { conversationThreadGlyph } from '../shared/conversation-status.js'
import type { ThreadState } from '../shared/projection.js'
import type { ConversationView, ProjectGitView, ProjectView } from '../shared/protocol.js'
import { pullRequestMarkLabel } from '../shared/pull-request-marks.js'
import { ownRightClicksOnly } from './context-menu-rules.js'
import { ConversationActionsMenu, ConversationContextMenu } from './conversation-actions-menu.js'
import {
	type ConversationActionId,
	type ConversationActionInput,
	archiveBlockedReason,
} from './conversation-actions.js'
import { usePullRequestMark } from './conversation-pull-requests.js'
import { ConversationStatusMark } from './conversation-status-mark.js'
import {
	ArchiveIcon,
	ClockIcon,
	MoreHorizontalIcon,
	PinIcon,
	TerminalIcon,
	WorktreeIcon,
} from './icons.js'
import { cn } from './lib/utils.js'
import { PullRequestRowMark } from './pull-request-row-mark.js'
import { currentRowButton } from './row-focus.js'
import { endRowRename, startRowRename, useRowRename } from './row-rename.js'
import { ROW_TITLE_CHARS, shortenTitle } from './short-title.js'
import { useSidebarArrangement } from './sidebar-arrangement-store.js'
import { carry } from './sidebar-carry.js'
import { createHoverIntent, relativeAge } from './sidebar-hover-card.js'
import type { ReorderRow } from './sidebar-reorder.js'
import { SidebarRowRename } from './sidebar-row-rename.js'
import { SectionMoveMenu } from './sidebar-section-moves.js'
import { useStatusMarks } from './status-marks.js'
import { ThreadHoverCard } from './thread-hover-card.js'
import { type RowAnswers, ThreadRequestCard, rowWaiting } from './thread-request-card.js'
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
	/** Saves a name typed into the row; absent when the host cannot rename. */
	rename?: (view: ConversationView, title: string) => Promise<boolean> | undefined
	/** A name to offer while a row's name field is empty; absent when the host offers none. */
	suggestTitle?: (view: ConversationView) => Promise<string | null>
	/** Absent when the host cannot pin. Used by the selection bar; a row pins from its menu. */
	pin?: (view: ConversationView) => void
	loadGit?: (projectId: string) => Promise<ProjectGitView | null>
	/** Answers a waiting request from the row's card. Absent where a row only shows that it waits. */
	answer?: RowAnswers
}

/** A project name this short is always shown whole; a longer one gives way to the conversation's name. */
const SHORT_PROJECT_LABEL = 10

// While any row's menu is open no other row opens a card beside it.
let menusOpen = 0

/** What Tab steps through in a card that answers. */
const STOPS =
	'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), textarea, summary, [tabindex="0"]'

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
	reorder,
}: {
	/** Present where the person orders the rows themselves. */
	reorder?: ReorderRow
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
	// A row is dragged into a section once there is one to take it.
	const sectioned = useSidebarArrangement().sections.length > 0
	const renameKey = useId()
	const renaming = useRowRename(renameKey)
	// A row that leaves its list takes the unfinished edit with it.
	useEffect(() => () => endRowRename(renameKey), [renameKey])
	/** A name that could not be saved, to type on from. */
	const unsaved = useRef<string>(undefined)
	// A button's tooltip opens beside the row, off the group's outer edge: above or below it would
	// sit on the neighbouring rows' titles and buttons, and left of it on the other button.
	const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null)
	const actionTip = {
		anchor: actionsEl,
		side: 'right' as const,
		sideOffset: 8,
	}
	const rowButton = useRef<HTMLButtonElement>(null)
	const time = relativeAge(conversation.updatedAt, Date.now())
	const [cardOpen, setCardOpen] = useState(false)
	const [menuOpen, setMenuOpen] = useState(false)
	const focusInCard = useRef(false)
	const intent = useMemo(
		() =>
			createHoverIntent({
				onOpen: () => setCardOpen(true),
				onClose: () => {
					// A card that is gone holds no keyboard: a later answer must not pull it to this row.
					focusInCard.current = false
					setCardOpen(false)
				},
			}),
		[],
	)
	useEffect(() => () => intent.cancel(), [intent])
	// A conversation that waits for the person has a card to answer from: the pointer and the
	// keyboard go into it. One that opened so stays enterable until it closes, also once answered.
	const answers = checkbox ? undefined : rowActions?.answer
	const waiting = answers ? rowWaiting(thread) : undefined
	const entered = useRef(false)
	if (!cardOpen) entered.current = false
	else if (waiting) entered.current = true
	const holds = cardOpen && entered.current
	const card = useRef<HTMLDivElement>(null)
	const inCard = (node: EventTarget | null) =>
		node instanceof Node && Boolean(card.current?.contains(node))
	/** The pointer or the keyboard left: a card that answers stays while the other is still with it. */
	const letGo = () => {
		if (card.current?.matches(':hover') || rowButton.current?.matches(':hover')) return
		if (!inCard(document.activeElement)) intent.leave()
	}
	/** The keyboard is in the card of another row. */
	const keyboardElsewhere = () => {
		const held = document.activeElement?.closest('[data-row-card]')
		return Boolean(held) && held !== card.current
	}
	const waitingId = waiting?.request?.id
	// The buttons that held the keyboard leave with their request: it goes back to the row.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the request changing is the event
	useEffect(() => {
		if (!focusInCard.current || document.activeElement !== document.body) return
		focusInCard.current = false
		rowButton.current?.focus()
	}, [waitingId])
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
		const close = (event: Event) => {
			const scrolled = event.target
			if (event.type === 'scroll' && scrolled instanceof Node) {
				// A card that answers may scroll inside itself.
				if (card.current?.contains(scrolled)) return
				// The open conversation scrolls itself while a reply is written: a card that answers
				// goes only when what scrolled carries its row.
				if (entered.current && !scrolled.contains(rowButton.current)) return
			}
			intent.cancel()
		}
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
	// The pull request takes the mark's place only when the row has nothing else to say.
	const linked = usePullRequestMark(conversation.id)
	const pullRequest = glyph.kind === 'idle' ? linked : undefined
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
			pullRequest ? pullRequestMarkLabel(pullRequest) : undefined,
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
	const renames = actions?.rename
	const suggests = actions?.suggestTitle
	/** Double-click and F2 ask for what the menu's Rename asks for, where the menu offers it. */
	const askRename = () => {
		if (!actions || !renames) return
		const input = actions.input(conversation)
		if (input.isPal || !input.can.rename) return
		intent.cancel()
		actions.run('rename', conversation, rowButton.current)
	}
	// A Pal conversation belongs to its Pal's own list.
	const sectionItem = conversation.palId
		? undefined
		: {
				kind: 'conversations' as const,
				id: conversation.id,
				unpin: conversation.pinned && actions?.pin ? () => actions.pin?.(conversation) : undefined,
			}
	const carries = sectioned && Boolean(actions && sectionItem)
	const rowProps = {
		'data-thread-item': true,
		'data-rename-key': renames ? renameKey : undefined,
		'data-session-id': conversation.id,
		'data-sidebar-key': `conversation:${conversation.id}`,
		className:
			'sidebar-thread-item relative list-none [content-visibility:auto] [contain-intrinsic-size:auto_var(--frame-thread-height)]',
		// A name being typed has no buttons over it, so it is not faded for them.
		'data-removable': actions && !renaming ? true : undefined,
		'data-action-count': actions && !renaming ? (archiveButton ? 2 : 1) : undefined,
		'data-menu-open': menuOpen || undefined,
		'data-status': glyph.kind === 'idle' ? undefined : glyph.kind,
		onPointerEnter: (event: React.PointerEvent) => {
			// Nor while the keyboard is in one row's card: a second one would open over it.
			if (event.pointerType === 'touch' || menusOpen > 0 || keyboardElsewhere()) return
			intent.enter()
		},
		onPointerLeave: () => (holds ? letGo() : intent.cancel()),
		onPointerDown: () => intent.cancel(),
		...reorder?.drop,
		// Text in a name being edited is selected by dragging over it.
		...(reorder && !renaming ? reorder.drag : undefined),
		draggable: !renaming && (Boolean(reorder) || carries) ? true : undefined,
		onDragStart: (event: React.DragEvent) => {
			intent.cancel()
			if (renaming) return
			reorder?.drag.onDragStart(event)
			if (carries && sectionItem)
				carry(event, {
					kind: 'conversations',
					id: conversation.id,
					pinned: conversation.pinned,
				})
		},
		onKeyDown: renaming ? undefined : reorder?.onKeyDown,
	}
	const saveName = (next: string) => {
		unsaved.current = undefined
		void Promise.resolve(renames?.(conversation, next)).then((saved) => {
			// The field comes back with what was typed; the reason is already said.
			if (saved !== false) return
			unsaved.current = next
			startRowRename(conversation.id, rowButton.current)
		})
	}
	const rowChildren = renaming ? (
		<div
			className={cn(
				'sidebar-conversation-button relative w-full overflow-hidden rounded-md text-left',
				active ? 'bg-sidebar-row-active text-sidebar-foreground' : 'text-sidebar-foreground',
			)}
		>
			<div className="conversation-row">
				<SidebarRowRename
					title={conversation.title}
					typed={unsaved.current}
					suggest={suggests ? () => suggests(conversation) : undefined}
					onDone={(next, keyboard) => {
						endRowRename(renameKey)
						if (next !== undefined) saveName(next)
						else unsaved.current = undefined
						if (keyboard) requestAnimationFrame(() => rowButton.current?.focus())
					}}
				/>
			</div>
		</div>
	) : (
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
							onDoubleClick={askRename}
							onFocus={(event) => {
								if (waiting && event.currentTarget.matches(':focus-visible')) intent.enter()
							}}
							onBlur={(event) => {
								if ((waiting || holds) && !inCard(event.relatedTarget)) letGo()
							}}
							onKeyDown={(event) => {
								if (holds && event.key === 'Tab' && !event.shiftKey) {
									const first = card.current?.querySelector<HTMLElement>(STOPS)
									if (first) {
										event.preventDefault()
										first.focus()
									}
									return
								}
								if (holds && event.key === 'Escape') {
									event.preventDefault()
									event.stopPropagation()
									intent.cancel()
									return
								}
								if (event.key !== 'F2' || !renames) return
								event.preventDefault()
								askRename()
							}}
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
								<ConversationStatusMark glyph={glyph} />
							</span>
						)}
						{pullRequest && <PullRequestRowMark mark={pullRequest} />}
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
					positionerClassName={holds ? undefined : 'pointer-events-none'}
					ref={card}
					data-row-card=""
					// Events in the card bubble to the row, which closes on a press and reorders on keys.
					onPointerEnter={() => holds && intent.enter()}
					onPointerLeave={() => holds && letGo()}
					onPointerDown={(event) => event.stopPropagation()}
					onClick={(event) => event.stopPropagation()}
					onDoubleClick={(event) => event.stopPropagation()}
					onContextMenu={(event) => event.stopPropagation()}
					onFocus={() => {
						focusInCard.current = true
						intent.enter()
					}}
					onBlur={(event) => {
						if (inCard(event.relatedTarget)) return
						focusInCard.current = false
						if (event.relatedTarget !== rowButton.current) letGo()
					}}
					onKeyDown={(event) => {
						event.stopPropagation()
						if (event.key === 'Escape') {
							event.preventDefault()
							rowButton.current?.focus()
							intent.cancel()
						} else if (event.key === 'Tab') {
							const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)]
							if (event.target !== (event.shiftKey ? stops[0] : stops.at(-1))) return
							// Back to the row; past the last button, Tab goes on from there.
							if (event.shiftKey) event.preventDefault()
							rowButton.current?.focus()
						}
					}}
				>
					{waiting && answers ? (
						<ThreadRequestCard
							conversation={conversation}
							project={project}
							waiting={waiting}
							answers={answers}
							onOpen={() => {
								intent.cancel()
								onClick()
							}}
						/>
					) : (
						<ThreadHoverCard
							conversation={conversation}
							project={project}
							messages={thread?.messages}
							loadGit={rowActions?.loadGit}
						/>
					)}
				</PreviewCardPopup>
			</PreviewCard>
			{actions && (
				<div
					ref={setActionsEl}
					className="sidebar-thread-actions"
					// The buttons take the card's place, but not from under the keyboard.
					onPointerEnter={() => inCard(document.activeElement) || intent.cancel()}
					// A right-click inside the open menu is not one on the row, nor is one on its button.
					onContextMenu={ownRightClicksOnly}
				>
					<ConversationActionsMenu
						move={reorder}
						section={sectionItem && <SectionMoveMenu item={sectionItem} />}
						input={() => actions.input(conversation)}
						mac={actions.mac}
						label={`${conversation.title} actions`}
						restoreFocus={() => currentRowButton(rowButton.current, conversation.id)}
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
			move={reorder}
			section={sectionItem && <SectionMoveMenu item={sectionItem} />}
			getInput={() => rowActions.input(conversation)}
			mac={rowActions.mac}
			label={`${conversation.title} actions`}
			render={<li {...rowProps} />}
			restoreFocus={() => currentRowButton(rowButton.current, conversation.id)}
			onOpenChange={onMenuOpenChange}
			onAction={(id) => rowActions.run(id, conversation, rowButton.current)}
		>
			{rowChildren}
		</ConversationContextMenu>
	)
}
