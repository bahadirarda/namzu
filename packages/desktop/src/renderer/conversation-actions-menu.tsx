import { ContextMenu } from '@base-ui/react/context-menu'
import { Menu } from '@base-ui/react/menu'
import {
	Fragment,
	type MutableRefObject,
	type ReactElement,
	type ReactNode,
	type Ref,
	useRef,
} from 'react'
import { useCommandShortcuts } from './command-shortcuts-context.js'
import { keyboardTaken, openContextMenuByKey, useHeldPress } from './context-menu-rules.js'
import {
	type ConversationActionEntry,
	type ConversationActionId,
	type ConversationActionInput,
	type ConversationIconId,
	ariaShortcut,
	conversationActionGroups,
	shortcutLabel,
} from './conversation-actions.js'
import { CodeIcon, ExternalLinkIcon } from './file-panel/file-icons.js'
import {
	AppWindowIcon,
	ArchiveIcon,
	ArrowDownIcon,
	ArrowUpIcon,
	ChevronRightIcon,
	CircleIcon,
	ConversationIcon,
	CopyIcon,
	DotIcon,
	FileTextIcon,
	FolderIcon,
	FolderInputIcon,
	FolderOpenIcon,
	GitForkIcon,
	HashIcon,
	type IconComponent,
	PencilIcon,
	PinIcon,
	PinOffIcon,
	SideChatIcon,
	SplitRightIcon,
	TerminalIcon,
	TrashIcon,
	WorktreeIcon,
} from './icons.js'
import './conversation-actions-menu.css'
import { MENU_OFFSET } from './menu-metrics.js'
import { FLOATING_PADDING } from './ui/floating.js'

const ICONS: Record<ConversationIconId, IconComponent> = {
	rename: PencilIcon,
	pin: PinIcon,
	unpin: PinOffIcon,
	'mark-unread': DotIcon,
	'mark-read': CircleIcon,
	'side-chat': SideChatIcon,
	fork: GitForkIcon,
	'move-project': FolderInputIcon,
	'move-worktree': WorktreeIcon,
	copy: CopyIcon,
	reply: ConversationIcon,
	markdown: FileTextIcon,
	id: HashIcon,
	path: FolderIcon,
	'open-in': ExternalLinkIcon,
	editor: CodeIcon,
	'folder-open': FolderOpenIcon,
	terminal: TerminalIcon,
	'move-right': SplitRightIcon,
	'move-window': AppWindowIcon,
	archive: ArchiveIcon,
	delete: TrashIcon,
}

// These open a dialog or change which pane shows the conversation, and so own focus afterwards.
const TAKES_FOCUS = new Set<ConversationActionId>([
	'rename',
	'archive',
	'delete',
	'side-chat',
	'fork',
	'move-project',
	'move-worktree',
	'move-right',
	'move-window',
])

// A dialog that dims the window opens once the menu has finished closing, so no half-faded menu
// shows under the scrim.
const OPENS_AFTER_CLOSE = new Set<ConversationActionId>(['delete', 'move-worktree'])

function runAfterClose(open: boolean, later: MutableRefObject<(() => void) | null>) {
	if (open) return
	const run = later.current
	later.current = null
	run?.()
}

function EntryItem({
	entry,
	mac,
	busy,
	onSelect,
}: {
	entry: ConversationActionEntry
	mac: boolean
	busy: boolean
	onSelect: (id: ConversationActionId) => void
}) {
	const Icon = ICONS[entry.icon]
	const shortcuts = useCommandShortcuts()
	const keys = shortcutLabel(entry.id, mac, shortcuts)
	const body = (
		<>
			<Icon aria-hidden="true" />
			<span className="conversation-actions-label">{entry.label}</span>
		</>
	)
	if (entry.children)
		return (
			<Menu.SubmenuRoot>
				<Menu.SubmenuTrigger
					className="conversation-actions-item"
					disabled={busy || !!entry.reason}
					title={entry.reason}
					aria-description={entry.reason}
				>
					{body}
					<ChevronRightIcon className="conversation-actions-chevron" aria-hidden="true" />
				</Menu.SubmenuTrigger>
				<Menu.Portal>
					<Menu.Positioner
						collisionPadding={FLOATING_PADDING}
						className="conversation-actions-positioner"
						sideOffset={MENU_OFFSET}
						alignOffset={-6}
					>
						<Menu.Popup className="conversation-actions-popup" aria-label={entry.label}>
							{entry.children.map((child) => (
								<EntryItem key={child.id} entry={child} mac={mac} busy={busy} onSelect={onSelect} />
							))}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.SubmenuRoot>
		)
	return (
		<Menu.Item
			className="conversation-actions-item"
			data-destructive={entry.destructive || undefined}
			disabled={busy || !!entry.reason}
			title={entry.reason}
			aria-description={entry.reason}
			// The hint is announced through aria-keyshortcuts, not read again as part of the name.
			aria-label={entry.label}
			aria-keyshortcuts={ariaShortcut(entry.id, mac, shortcuts)}
			onClick={() => onSelect(entry.id)}
		>
			{body}
			{keys && <kbd className="conversation-actions-keys">{keys}</kbd>}
		</Menu.Item>
	)
}

/** Moving a row in a list the person orders; absent where the order is not theirs. */
export interface RowMove {
	up?: () => void
	down?: () => void
}

function MoveItems({ move }: { move: RowMove }) {
	return (
		<>
			{move.up && (
				<Menu.Item className="conversation-actions-item" onClick={move.up}>
					<ArrowUpIcon aria-hidden="true" />
					<span className="conversation-actions-label">Move up</span>
				</Menu.Item>
			)}
			{move.down && (
				<Menu.Item className="conversation-actions-item" onClick={move.down}>
					<ArrowDownIcon aria-hidden="true" />
					<span className="conversation-actions-label">Move down</span>
				</Menu.Item>
			)}
		</>
	)
}

function ActionGroups({
	groups,
	mac,
	busy,
	afterMove,
	move,
	section,
	onSelect,
}: {
	/** "Move to section", after the pin items. */
	section?: ReactNode
	move?: RowMove
	/** A function is read only when this renders, which a closed menu never does. */
	groups: ConversationActionEntry[][] | (() => ConversationActionEntry[][])
	mac: boolean
	busy: boolean
	afterMove?: ReactNode
	onSelect: (id: ConversationActionId) => void
}) {
	const resolved = typeof groups === 'function' ? groups() : groups
	return resolved.map((group, index) => (
		<Fragment key={group[0]?.id ?? index}>
			{index > 0 && <Menu.Separator className="conversation-actions-separator" />}
			{group.map((entry) => (
				<EntryItem key={entry.id} entry={entry} mac={mac} busy={busy} onSelect={onSelect} />
			))}
			{afterMove && group.some((entry) => entry.id === 'move-window') && afterMove}
			{move && group.some((entry) => entry.id === 'pin') && <MoveItems move={move} />}
			{group.some((entry) => entry.id === 'pin') && section}
		</Fragment>
	))
}

/**
 * The same menu, opened by right-click, long-press or the keyboard's context-menu key
 * (Shift+F10) on the element it wraps. `render` supplies that element.
 */
export function ConversationContextMenu({
	getInput,
	mac,
	busy = false,
	label,
	render,
	children,
	restoreFocus,
	onOpenChange,
	onAction,
	move,
	section,
}: {
	section?: ReactNode
	move?: RowMove
	/** Read when the menu opens, so a closed row computes nothing. */
	getInput: () => ConversationActionInput
	mac: boolean
	busy?: boolean
	label: string
	render: ReactElement
	children: ReactNode
	/** Where focus returns when the menu closes without an action that moves it. */
	restoreFocus: () => HTMLElement | null
	onOpenChange?: (open: boolean) => void
	onAction: (id: ConversationActionId) => void
}) {
	const accepted = useRef(false)
	const later = useRef<(() => void) | null>(null)
	const held = useHeldPress()
	return (
		<ContextMenu.Root
			onOpenChange={(open, details) => {
				if (held.keep(open, details)) return
				if (open) accepted.current = false
				onOpenChange?.(open)
			}}
			onOpenChangeComplete={(open) => runAfterClose(open, later)}
		>
			<ContextMenu.Trigger
				render={render}
				onContextMenu={held.pressed}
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
						onMouseUpCapture={held.released}
						// A row that is gone gives nobody: the library would pick what had the keyboard before.
						finalFocus={() =>
							accepted.current || keyboardTaken() ? false : (restoreFocus() ?? false)
						}
					>
						<ActionGroups
							groups={() => conversationActionGroups(getInput())}
							mac={mac}
							busy={busy}
							move={move}
							section={section}
							onSelect={(id) => {
								if (TAKES_FOCUS.has(id)) accepted.current = true
								if (OPENS_AFTER_CLOSE.has(id)) later.current = () => onAction(id)
								else onAction(id)
							}}
						/>
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	)
}

/**
 * One menu for a conversation, used by the header and by each tab. The caller supplies the
 * trigger button and performs the actions; this component only decides what is offered.
 */
export function ConversationActionsMenu({
	input,
	mac,
	busy = false,
	trigger,
	triggerRef,
	label,
	align = 'end',
	leading,
	afterMove,
	trailing,
	acceptedRef,
	restoreFocus,
	onOpenChange,
	onAction,
	move,
	section,
}: {
	section?: ReactNode
	move?: RowMove
	/** A function is read when the menu opens, so a closed menu computes nothing. */
	input: ConversationActionInput | (() => ConversationActionInput)
	mac: boolean
	busy?: boolean
	/** The button the menu opens from; its accessible name is the caller's. */
	trigger: ReactElement
	triggerRef?: Ref<HTMLElement>
	label: string
	align?: 'start' | 'center' | 'end'
	/** Items that belong to one surface only, above the shared items. */
	leading?: ReactNode
	/** Extra items that continue the move group, such as a tab's "Split down". */
	afterMove?: ReactNode
	/** Items after the shared ones, set off by a rule. */
	trailing?: ReactNode
	/** Set by the caller's own items so focus is not pulled back to the trigger after them. */
	acceptedRef?: MutableRefObject<boolean>
	/** Where focus returns instead of the trigger, for a trigger that is hidden again by then. */
	restoreFocus?: () => HTMLElement | null
	onOpenChange?: (open: boolean) => void
	onAction: (id: ConversationActionId, trigger: HTMLElement | null) => void
}) {
	const ownAccepted = useRef(false)
	const accepted = acceptedRef ?? ownAccepted
	const opener = useRef<HTMLElement | null>(null)
	const later = useRef<(() => void) | null>(null)
	const groups =
		typeof input === 'function'
			? () => conversationActionGroups(input())
			: conversationActionGroups(input)
	return (
		<Menu.Root
			onOpenChange={(open) => {
				if (open) accepted.current = false
				onOpenChange?.(open)
			}}
			onOpenChangeComplete={(open) => runAfterClose(open, later)}
		>
			<Menu.Trigger
				render={trigger}
				ref={(node: HTMLElement | null) => {
					opener.current = node
					if (typeof triggerRef === 'function') triggerRef(node)
					else if (triggerRef) (triggerRef as { current: HTMLElement | null }).current = node
				}}
			/>
			<Menu.Portal>
				<Menu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="conversation-actions-positioner"
					align={align}
					sideOffset={MENU_OFFSET}
				>
					<Menu.Popup
						className="conversation-actions-popup"
						aria-label={label}
						finalFocus={() =>
							accepted.current || keyboardTaken()
								? false
								: (restoreFocus?.() ?? opener.current ?? !restoreFocus)
						}
					>
						{leading && (
							<>
								{leading}
								<Menu.Separator className="conversation-actions-separator" />
							</>
						)}
						<ActionGroups
							groups={groups}
							mac={mac}
							busy={busy}
							afterMove={afterMove}
							move={move}
							section={section}
							onSelect={(id) => {
								if (TAKES_FOCUS.has(id)) accepted.current = true
								const trigger = opener.current
								if (OPENS_AFTER_CLOSE.has(id)) later.current = () => onAction(id, trigger)
								else onAction(id, trigger)
							}}
						/>
						{trailing && (
							<>
								<Menu.Separator className="conversation-actions-separator" />
								{trailing}
							</>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}
