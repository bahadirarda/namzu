import { ContextMenu } from '@base-ui/react/context-menu'
import { Menu } from '@base-ui/react/menu'
import { Fragment, type KeyboardEvent, type ReactElement, type ReactNode, useRef } from 'react'
import {
	ArchiveIcon,
	ArrowDownIcon,
	ArrowUpIcon,
	CodeIcon,
	FolderOpenIcon,
	MoreHorizontalIcon,
	PencilIcon,
	PinIcon,
	PinOffIcon,
	RefreshIcon,
	SettingsIcon,
	TerminalIcon,
	XIcon,
} from './icons.js'
import { Button } from './ui/button.js'
import './conversation-actions-menu.css'
import {
	keyboardTaken,
	openContextMenuByKey,
	ownRightClicksOnly,
	ownTouchesOnly,
	useHeldPress,
} from './context-menu-rules.js'
import { MENU_OFFSET } from './menu-metrics.js'
import {
	type ProjectMenuEntry,
	projectMenuEntries,
	projectMenuKeyFor,
} from './project-row-model.js'
import { type SectionItem, SectionMoveMenu } from './sidebar-section-moves.js'
import { FLOATING_PADDING } from './ui/floating.js'

/** What a project row can do. Removal is last, and only here: never a one-click button on the row. */
export interface ProjectRowActions {
	/** Pin the project to the top of the list, or take it off again. */
	onPin?: () => void
	/** Whether the project is pinned now: the item then reads "Unpin". */
	pinned?: boolean
	/** Move the project one place; absent at the end of its group. */
	onMoveUp?: () => void
	onMoveDown?: () => void
	/** Give up the order made by hand; absent when there is none. */
	onResetOrder?: () => void
	/** The project as "Move to section" takes it. */
	section?: SectionItem
	/** Edit the project: opens its Project settings. */
	onEdit?: () => void
	/** Show the folder in the system's file manager. */
	onOpenFolder?: () => void
	/** The item's words, by platform; absent reads "Open in File Manager". */
	openFolderLabel?: string
	/** Open the folder in the person's editor, named by `editorLabel`. */
	onOpenEditor?: () => void
	editorLabel?: string
	/** Open a terminal in the folder. */
	onOpenTerminal?: () => void
	/** Archive every chat of the project; the caller confirms and performs it. */
	onArchiveChats?: () => void
	/** There is nothing to archive: the item stays and reads as unavailable. */
	archiveChatsDisabled?: boolean
	/** Switch the sidebar to its archived conversations, from every project. */
	onArchived?: () => void
	onRestart?: () => void
	/** Leave Namzu; the caller confirms and performs it. */
	onRemove: () => void
}

// These open a dialog, a page or another list, and so own the keyboard afterwards. Every other item
// leaves the person where they were.
const TAKES_FOCUS = new Set<ProjectMenuEntry['id']>(['edit', 'archive', 'archived', 'remove'])

function ProjectMenuItems({
	actions,
	accepted,
}: {
	actions: ProjectRowActions
	accepted: { current: boolean }
}) {
	const run = (id: ProjectMenuEntry['id'], action: () => void) => () => {
		if (TAKES_FOCUS.has(id)) accepted.current = true
		action()
	}
	const handlers: Record<ProjectMenuEntry['id'], (() => void) | undefined> = {
		pin: actions.onPin,
		'move-up': actions.onMoveUp,
		'move-down': actions.onMoveDown,
		'reset-order': actions.onResetOrder,
		edit: actions.onEdit,
		editor: actions.onOpenEditor,
		open: actions.onOpenFolder,
		terminal: actions.onOpenTerminal,
		archive: actions.onArchiveChats,
		archived: actions.onArchived,
		restart: actions.onRestart,
		remove: actions.onRemove,
	}
	const icons = {
		pin: actions.pinned ? PinOffIcon : PinIcon,
		'move-up': ArrowUpIcon,
		'move-down': ArrowDownIcon,
		'reset-order': RefreshIcon,
		edit: PencilIcon,
		settings: SettingsIcon,
		editor: CodeIcon,
		open: FolderOpenIcon,
		terminal: TerminalIcon,
		archive: ArchiveIcon,
		archived: ArchiveIcon,
		restart: RefreshIcon,
		remove: XIcon,
	}
	const entries = projectMenuEntries(actions)
	// "Move to section" follows the items that move the project.
	const after = entries
		.filter((entry) => ['pin', 'move-up', 'move-down', 'reset-order'].includes(entry.id))
		.at(-1)?.id
	return (
		<>
			{entries.map((entry) => {
				const Icon = icons[entry.id]
				const action = handlers[entry.id]
				if (!action) return null
				return (
					<Fragment key={entry.id}>
						{entry.separated && <Menu.Separator className="conversation-actions-separator" />}
						<Menu.Item
							className="conversation-actions-item"
							data-menu-key={entry.key ? entry.id : undefined}
							aria-keyshortcuts={entry.key}
							data-destructive={entry.destructive ? '' : undefined}
							disabled={entry.disabled}
							onClick={run(entry.id, action)}
						>
							<Icon aria-hidden="true" />
							<span className="conversation-actions-label">{entry.label}</span>
							{entry.key && (
								<span className="conversation-actions-keys" aria-hidden="true">
									{entry.key}
								</span>
							)}
						</Menu.Item>
						{entry.id === after && actions.section && <SectionMoveMenu item={actions.section} />}
					</Fragment>
				)
			})}
		</>
	)
}

/** P, E, O and A pick the item of that name while the menu is open, as the menu shows beside each. */
function pressMenuKey(event: KeyboardEvent<HTMLElement>): void {
	const name = projectMenuKeyFor(event)
	if (!name) return
	const item = event.currentTarget.querySelector<HTMLElement>(`[data-menu-key="${name}"]`)
	if (!item || item.hasAttribute('data-disabled')) return
	event.preventDefault()
	item.click()
}

/** The project row's right-click menu (also Shift+F10 and the context-menu key). */
export function ProjectContextMenu({
	label,
	render,
	children,
	restoreFocus,
	onOpenChange,
	actions,
}: {
	label: string
	render: ReactElement
	children: ReactNode
	restoreFocus: () => HTMLElement | null
	onOpenChange?: (open: boolean) => void
	actions: ProjectRowActions
}) {
	const accepted = useRef(false)
	const held = useHeldPress()
	return (
		<ContextMenu.Root
			onOpenChange={(open, details) => {
				if (held.keep(open, details)) return
				if (open) accepted.current = false
				onOpenChange?.(open)
			}}
		>
			<ContextMenu.Trigger
				render={render}
				onContextMenu={(event) => {
					ownRightClicksOnly(event)
					held.pressed(event)
				}}
				onTouchStart={ownTouchesOnly}
				onKeyDown={openContextMenuByKey}
			>
				{children}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="conversation-actions-positioner"
					sideOffset={2}
				>
					<ContextMenu.Popup
						className="conversation-actions-popup"
						aria-label={label}
						onKeyDown={pressMenuKey}
						onMouseUpCapture={held.released}
						finalFocus={() =>
							accepted.current || keyboardTaken() ? false : (restoreFocus() ?? true)
						}
					>
						<ProjectMenuItems actions={actions} accepted={accepted} />
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	)
}

/** The "…" button on the row: the same menu as the right-click one, for someone who never right-clicks. */
export function ProjectMoreMenu({
	label,
	triggerLabel,
	restoreFocus,
	onOpenChange,
	actions,
}: {
	label: string
	triggerLabel: string
	restoreFocus: () => HTMLElement | null
	onOpenChange?: (open: boolean) => void
	actions: ProjectRowActions
}) {
	const accepted = useRef(false)
	return (
		<Menu.Root
			onOpenChange={(open) => {
				if (open) accepted.current = false
				onOpenChange?.(open)
			}}
		>
			<Menu.Trigger
				render={
					<Button
						variant="ghost-muted"
						size="icon-xs"
						className="sidebar-project-more"
						aria-label={triggerLabel}
					/>
				}
			>
				<MoreHorizontalIcon aria-hidden="true" />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="conversation-actions-positioner"
					align="end"
					sideOffset={MENU_OFFSET}
				>
					<Menu.Popup
						className="conversation-actions-popup"
						aria-label={label}
						onKeyDown={pressMenuKey}
						finalFocus={() =>
							accepted.current || keyboardTaken() ? false : (restoreFocus() ?? true)
						}
					>
						<ProjectMenuItems actions={actions} accepted={accepted} />
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}
