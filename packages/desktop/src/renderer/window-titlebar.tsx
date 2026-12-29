import { Menu } from '@base-ui/react/menu'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { commandHint } from '../shared/commands.js'
import type {
	WindowChrome,
	WindowMenu,
	WindowMenuEntry,
	WindowMenuModel,
} from '../shared/protocol.js'
import { type UpdateState, updateMenuEntry } from '../shared/update-protocol.js'
import { NEW_PROJECT_LABEL, USE_EXISTING_FOLDER_LABEL } from './add-project-menu.js'
import { useCommandShortcuts } from './command-shortcuts-context.js'
import { anotherMenuOpen } from './context-menu-rules.js'
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	CheckIcon,
	ChevronRightIcon,
	MenuIcon,
	PanelLeftIcon,
} from './icons.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'
import { acceleratorLabel, guessChromePlatform } from './window-menu-labels.js'
import { watchScrims } from './window-scrim.js'

// A submenu opens to the side of its row, 4 from the menu it belongs to: the row is the popup's padding
// (4) and border (1) inside that menu's edge, so the offset from the row adds them.
const SUBMENU_GAP = 4
const POPUP_EDGE = 5
type MenuGroup = 'file' | WindowMenu
/** A button's words: its name, then its keys as the menus write them. */
const titleWithKeys = (label: string, keys: string | undefined, mac: boolean) =>
	keys ? `${label} · ${acceleratorLabel(keys, mac)}` : label
const GROUPS: readonly { id: MenuGroup; label: string }[] = [
	{ id: 'file', label: 'File' },
	{ id: 'edit', label: 'Edit' },
	{ id: 'view', label: 'View' },
	{ id: 'window', label: 'Window' },
	{ id: 'help', label: 'Help' },
]
const POPUP =
	'window-titlebar-popup dropdown-glass min-w-52 rounded-lg p-1 text-base text-popover-foreground shadow-[var(--shadow-popover)] outline-none'

/**
 * The header's left cluster: the menu button (where the platform has no menu bar), the sidebar toggle,
 * back and forward. The window's own buttons are the system's, drawn over the right end of the band.
 */
export function WindowTitlebar({
	appearance,
	onBack,
	onForward,
	canGoBack,
	canGoForward,
	onToggleSidebar,
	sidebarExpanded,
	sidebarPeeking = false,
	sidebarPeeks = false,
	waitingUnseen = false,
	sidebarNotice,
	onOpenProject,
	onCreateProject,
	onNewConversation,
	onNewWindow,
	onOpenSettings,
	newConversationDisabled = false,
	update,
	onError,
}: {
	appearance: 'light' | 'dark' | 'system'
	onBack: () => void
	onForward: () => void
	canGoBack: boolean
	canGoForward: boolean
	onToggleSidebar: () => void
	sidebarExpanded: boolean
	/** The closed sidebar is over the page. */
	sidebarPeeking?: boolean
	/** The sidebar is closed, so pointing at its button brings it over the page. */
	sidebarPeeks?: boolean
	/** A conversation in the hidden sidebar is waiting for the person. */
	waitingUnseen?: boolean
	/** What else in the hidden sidebar wants the person: its update, or a scheduled task. */
	sidebarNotice?: string
	onOpenProject: () => void
	onCreateProject?: () => void
	onNewConversation: () => void
	onNewWindow: () => void
	onOpenSettings: () => void
	newConversationDisabled?: boolean
	/** The app's update, for the menu's one row about it. */
	update?: MenuUpdate
	onError: (message: string) => void
}) {
	const shortcuts = useCommandShortcuts()
	const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
	const sidebarKeys = commandHint('toggle-sidebar', mac, shortcuts)
	const backKeys = commandHint('history-back', mac, shortcuts)
	const forwardKeys = commandHint('history-forward', mac, shortcuts)
	const sidebarMark =
		sidebarNotice ?? (waitingUnseen ? 'a conversation is waiting for you' : undefined)
	const sidebarLabel = sidebarMark ? `Toggle sidebar, ${sidebarMark}` : 'Toggle sidebar'
	const [chrome, setChrome] = useState<WindowChrome>(() => ({
		platform: guessChromePlatform(typeof navigator === 'undefined' ? '' : navigator.platform),
		height: 36,
	}))
	// The page's rules place the header's content by the platform: the window's buttons at the right on
	// Windows and Linux, the traffic lights at the left on macOS.
	useLayoutEffect(() => {
		document.documentElement.dataset.chromePlatform = chrome.platform
	}, [chrome.platform])
	useEffect(() => {
		let current = true
		void window.namzu
			.windowChrome()
			.then((value) => {
				if (current) setChrome(value)
			})
			.catch((error: unknown) => {
				if (current) onError(plainErrorText(error, 'set up the window'))
			})
		return () => {
			current = false
		}
	}, [onError])
	// Send the setting itself (system, light or dark), not the colour it resolved to: the main process
	// hands `system` to the device, which then repaints the app when Windows changes.
	useEffect(() => {
		void window.namzu
			.setWindowAppearance(appearance)
			.catch((error: unknown) => onError(plainErrorText(error, 'change the appearance')))
	}, [appearance, onError])
	useEffect(
		() =>
			watchScrims(document, (strength) => {
				void window.namzu
					.setWindowScrim(strength)
					.catch((error: unknown) => onError(plainErrorText(error, 'dim the window buttons')))
			}),
		[onError],
	)
	return (
		<header
			className="window-titlebar"
			data-platform={chrome.platform}
			aria-label="Application window"
		>
			<nav className="window-titlebar-cluster" aria-label="Window navigation" data-title-group>
				{chrome.platform !== 'darwin' && (
					<ApplicationMenu
						mac={false}
						onOpenProject={onOpenProject}
						onCreateProject={onCreateProject}
						onNewConversation={onNewConversation}
						onNewWindow={onNewWindow}
						onOpenSettings={onOpenSettings}
						newConversationDisabled={newConversationDisabled}
						update={update}
						onError={onError}
					/>
				)}
				<Button
					variant="ghost-muted"
					size="icon-sm"
					className="window-titlebar-button"
					aria-label={sidebarLabel}
					title={titleWithKeys(sidebarLabel, sidebarKeys, mac)}
					aria-controls="namzu-sidebar"
					data-sidebar-toggle
					aria-expanded={sidebarExpanded}
					data-peeking={sidebarPeeking ? '' : undefined}
					// Pointed at, the sidebar itself answers: the words are for the keyboard alone then.
					data-title-on-focus={sidebarPeeks ? '' : undefined}
					onClick={onToggleSidebar}
				>
					<PanelLeftIcon aria-hidden="true" />
					{sidebarMark && <span className="window-titlebar-waiting" aria-hidden="true" />}
				</Button>
				<div className="window-titlebar-history">
					<Button
						variant="ghost-muted"
						size="icon-sm"
						className="window-titlebar-button"
						aria-label="Go back"
						// Nowhere to go: no words either, so it does not react.
						title={canGoBack ? titleWithKeys('Go back', backKeys, mac) : undefined}
						disabled={!canGoBack}
						onClick={onBack}
					>
						<ArrowLeftIcon aria-hidden="true" />
					</Button>
					<Button
						variant="ghost-muted"
						size="icon-sm"
						className="window-titlebar-button"
						aria-label="Go forward"
						title={canGoForward ? titleWithKeys('Go forward', forwardKeys, mac) : undefined}
						disabled={!canGoForward}
						onClick={onForward}
					>
						<ArrowRightIcon aria-hidden="true" />
					</Button>
				</div>
			</nav>
		</header>
	)
}

function Row({
	entry,
	mac,
	onRun,
}: {
	entry: WindowMenuEntry
	mac: boolean
	onRun: (entry: WindowMenuEntry) => void
}) {
	if (entry.kind === 'separator') return <Menu.Separator className="window-titlebar-separator" />
	const keys = entry.accelerator ? acceleratorLabel(entry.accelerator, mac) : undefined
	const label = (
		<>
			<span>{entry.label}</span>
			{keys && <kbd>{keys}</kbd>}
		</>
	)
	if (entry.kind === 'checkbox')
		return (
			<Menu.CheckboxItem
				className="window-titlebar-item"
				checked={entry.checked === true}
				disabled={!entry.enabled}
				closeOnClick
				onCheckedChange={() => onRun(entry)}
			>
				{label}
				<span className="window-titlebar-check" aria-hidden="true">
					{entry.checked && <CheckIcon />}
				</span>
			</Menu.CheckboxItem>
		)
	return (
		<Menu.Item
			className="window-titlebar-item"
			disabled={!entry.enabled}
			onClick={() => onRun(entry)}
		>
			{label}
		</Menu.Item>
	)
}

export interface MenuUpdate {
	state: UpdateState
	onCheckByHand?: () => void
	onDownload?: () => void
	onRestart?: () => void
}

/**
 * One menu with File, Edit, View, Window and Help as rows, each opening its commands beside it. File
 * is the app's own; the others are the application menu's items as the main process holds them, so a
 * shortcut and a row run the same command.
 */
function ApplicationMenu({
	mac,
	onOpenProject,
	onCreateProject,
	onNewConversation,
	onNewWindow,
	onOpenSettings,
	newConversationDisabled,
	update,
	onError,
}: {
	mac: boolean
	onOpenProject: () => void
	onCreateProject?: () => void
	onNewConversation: () => void
	onNewWindow: () => void
	onOpenSettings: () => void
	newConversationDisabled: boolean
	update?: MenuUpdate
	onError: (message: string) => void
}) {
	const updateRow = update ? updateMenuEntry(update.state) : undefined
	const updateRun =
		updateRow?.action === 'check'
			? update?.onCheckByHand
			: updateRow?.action === 'download'
				? update?.onDownload
				: updateRow?.action === 'restart'
					? update?.onRestart
					: undefined
	const [open, setOpen] = useState(false)
	const [model, setModel] = useState<WindowMenuModel>({ edit: [], view: [], window: [], help: [] })
	const button = useRef<HTMLButtonElement>(null)
	// Edit's commands act on the field that had focus before the menu opened, so a command that ran
	// gives focus back there; leaving with Escape gives it to the button.
	const before = useRef<HTMLElement | null>(null)
	const pending = useRef<(() => void) | null>(null)
	const ranCommand = useRef(false)
	const refresh = useCallback(() => {
		void window.namzu
			.windowMenuModel()
			.then(setModel)
			.catch((error: unknown) => onError(plainErrorText(error, 'read the menu')))
	}, [onError])
	useEffect(() => refresh(), [refresh])
	const change = useCallback(
		(next: boolean) => {
			if (next) {
				const active = document.activeElement
				before.current = active instanceof HTMLElement && active !== button.current ? active : null
				pending.current = null
				refresh()
			}
			setOpen(next)
		},
		[refresh],
	)
	// Alt on its own opens the menu, as it does a menu bar; Alt with another key is that key's.
	useEffect(() => {
		let lone = false
		const down = (event: KeyboardEvent) => {
			lone =
				event.key === 'Alt' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.shiftKey
		}
		const up = (event: KeyboardEvent) => {
			if (event.key === 'Alt' && lone) {
				lone = false
				event.preventDefault()
				button.current?.focus()
				change(true)
			}
		}
		const cancel = () => {
			lone = false
		}
		window.addEventListener('keydown', down, true)
		window.addEventListener('keyup', up, true)
		window.addEventListener('pointerdown', cancel, true)
		return () => {
			window.removeEventListener('keydown', down, true)
			window.removeEventListener('keyup', up, true)
			window.removeEventListener('pointerdown', cancel, true)
		}
	}, [change])
	const run = (action: () => void) => {
		pending.current = action
		ranCommand.current = true
	}
	const runNative = (entry: WindowMenuEntry) =>
		run(() => {
			void window.namzu
				.runWindowMenuItem(entry.id)
				.catch((error: unknown) => onError(plainErrorText(error, 'run the command')))
		})
	const shortcuts = useCommandShortcuts()
	const newKeys = commandHint('new-conversation', mac, shortcuts)
	const openKeys = commandHint('open-project', mac, shortcuts)
	const windowKeys = commandHint('new-window', mac, shortcuts)
	const closeWindowKeys = commandHint('close-window', mac, shortcuts)
	const settingsKeys = commandHint('open-settings', mac, shortcuts)
	const file: ReactNode = (
		<>
			<Menu.Item
				className="window-titlebar-item"
				onClick={() => run(onNewConversation)}
				disabled={newConversationDisabled}
			>
				<span>New conversation</span>
				{newKeys && <kbd>{acceleratorLabel(newKeys, mac)}</kbd>}
			</Menu.Item>
			<Menu.Item
				className="window-titlebar-item"
				onClick={() => run(onNewWindow)}
				disabled={newConversationDisabled}
			>
				<span>New window</span>
				{windowKeys && <kbd>{acceleratorLabel(windowKeys, mac)}</kbd>}
			</Menu.Item>
			{onCreateProject && (
				<Menu.Item className="window-titlebar-item" onClick={() => run(onCreateProject)}>
					<span>{NEW_PROJECT_LABEL}</span>
				</Menu.Item>
			)}
			<Menu.Item className="window-titlebar-item" onClick={() => run(onOpenProject)}>
				<span>{USE_EXISTING_FOLDER_LABEL}</span>
				{openKeys && <kbd>{acceleratorLabel(openKeys, mac)}</kbd>}
			</Menu.Item>
			<Menu.Separator className="window-titlebar-separator" />
			<Menu.Item className="window-titlebar-item" onClick={() => window.close()}>
				<span>Close window</span>
				{closeWindowKeys && <kbd>{acceleratorLabel(closeWindowKeys, mac)}</kbd>}
			</Menu.Item>
			<Menu.Separator className="window-titlebar-separator" />
			<Menu.Item className="window-titlebar-item" onClick={() => run(onOpenSettings)}>
				<span>Settings…</span>
				{settingsKeys && <kbd>{acceleratorLabel(settingsKeys, mac)}</kbd>}
			</Menu.Item>
		</>
	)
	return (
		<Menu.Root
			open={open}
			onOpenChange={change}
			onOpenChangeComplete={(next) => {
				if (next) return
				const action = pending.current
				pending.current = null
				// Closing a submenu by hand and then the menu leaves focus on a row that is about to go,
				// and so on nothing, because the popup's own hand-back only covers the path where the root
				// had focus last. Whatever closed it, focus ends on the field Edit acts on or on the
				// button, never on the page; a click that moved focus elsewhere is left alone.
				const active = document.activeElement
				if (!active || active === document.body || active.closest('.window-titlebar-popup')) {
					const target =
						ranCommand.current && before.current?.isConnected ? before.current : button.current
					target?.focus()
				}
				ranCommand.current = false
				action?.()
			}}
		>
			<Menu.Trigger
				ref={button}
				render={
					<Button
						variant="ghost-muted"
						size="icon-sm"
						className="window-titlebar-button"
						aria-label="Menu"
						title="Menu · Alt"
					/>
				}
			>
				<MenuIcon aria-hidden="true" />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="z-(--z-popover) outline-none"
					align="start"
					sideOffset={4}
				>
					<Menu.Popup
						className={POPUP}
						aria-label="Menu"
						finalFocus={() => {
							if (anotherMenuOpen()) return false
							return ranCommand.current && before.current?.isConnected
								? before.current
								: button.current
						}}
					>
						{GROUPS.map(({ id, label }) => {
							const entries = id === 'file' ? [] : model[id]
							if (id !== 'file' && entries.length === 0) return null
							return (
								<Menu.SubmenuRoot key={id}>
									<Menu.SubmenuTrigger className="window-titlebar-item" data-menu-group={id}>
										<span>{label}</span>
										<ChevronRightIcon className="window-titlebar-chevron" aria-hidden="true" />
									</Menu.SubmenuTrigger>
									<Menu.Portal>
										<Menu.Positioner
											collisionPadding={FLOATING_PADDING}
											className="z-(--z-popover) outline-none"
											side="right"
											align="start"
											sideOffset={SUBMENU_GAP + POPUP_EDGE}
										>
											<Menu.Popup className={POPUP} aria-label={label}>
												{id === 'file'
													? file
													: entries.map((entry, index) => (
															<Row
																key={entry.id || `separator-${index}`}
																entry={entry}
																mac={mac}
																onRun={runNative}
															/>
														))}
											</Menu.Popup>
										</Menu.Positioner>
									</Menu.Portal>
								</Menu.SubmenuRoot>
							)
						})}
						{updateRow && (
							<>
								<Menu.Separator className="window-titlebar-separator" />
								<Menu.Item
									className="window-titlebar-item"
									data-menu-update=""
									disabled={!updateRun}
									onClick={() => updateRun && run(updateRun)}
								>
									<span>{updateRow.label}</span>
								</Menu.Item>
							</>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}
