import { Menu } from '@base-ui/react/menu'
import { PictureInPicture2, SlidersHorizontal } from 'lucide-react'
import { useRef } from 'react'
import {
	ComputerWorkspaceMenuItems,
	type ComputerWorkspaceToolbarProps,
} from './computer-workspace-toolbar.js'
import { anotherMenuOpen } from './context-menu-rules.js'
import { ConversationBar } from './conversation-bar.js'
import { ChevronDownIcon, MonitorIcon, PanelRightIcon, XIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import type { PalCharacterAppearance } from './pal-character.js'
import { PalAvatar, type PalContextProps, palStatusLabel } from './pal-context.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './computer-workspace-toolbar.css'

export interface PalBarProps extends ComputerWorkspaceToolbarProps {
	appearance?: PalCharacterAppearance
	status: PalContextProps['status']
	/** The panes the conversation view offers (session panel and the like) sit after the Pal's own. */
	children?: React.ReactNode
}

/** Names the computer's own buttons; the strip says "tab", the bar has none. */
export function palBarLabels(palName: string) {
	return {
		openComputer: `Open ${palName}’s computer`,
		closeComputer: `Close ${palName}’s computer`,
		actions: `Actions for ${palName}`,
	}
}

/**
 * The bar above a Pal's conversation when the strip of tabs is off: the same 40 px bar every
 * conversation gets, with the Pal's face, name and state, and what its tab used to carry: the
 * actions menu, the profile, and the computer with its chat controls.
 */
export function PalBar(props: PalBarProps) {
	const {
		palName,
		appearance,
		status,
		paused = false,
		activeTab,
		computerTabOpen,
		profileOpen = false,
		chatOpen = false,
		floating = false,
		busy = false,
		onToggleProfile,
		onOpenComputer,
		onCloseComputer,
		onToggleChat,
		onToggleFloating,
		children,
	} = props
	const labels = palBarLabels(palName)
	const trigger = useRef<HTMLButtonElement>(null)
	const accepted = useRef(false)
	const onComputer = computerTabOpen && activeTab === 'computer'
	return (
		<ConversationBar
			title={palName}
			leading={<PalAvatar name={palName} compact appearance={appearance} paused={paused} />}
			project={palStatusLabel(status)}
			disabled={busy}
			actions={
				<Menu.Root
					onOpenChange={(open) => {
						if (open) accepted.current = false
					}}
				>
					<Menu.Trigger
						render={
							<Button
								ref={trigger}
								variant="ghost-muted"
								size="icon-xs"
								className="conversation-bar-chevron"
								aria-label={labels.actions}
							/>
						}
					>
						<ChevronDownIcon className="size-4" aria-hidden="true" />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner
							collisionPadding={FLOATING_PADDING}
							className="computer-workspace-menu-positioner"
							align="start"
							sideOffset={MENU_OFFSET}
						>
							<Menu.Popup
								className="computer-workspace-menu"
								aria-label={`${palName} actions`}
								finalFocus={() =>
									accepted.current || anotherMenuOpen() ? false : (trigger.current ?? true)
								}
							>
								<ComputerWorkspaceMenuItems
									{...props}
									onAccepted={() => {
										accepted.current = true
									}}
								/>
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			}
		>
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							variant="ghost-muted"
							size="icon-sm"
							aria-label={`${profileOpen ? 'Hide' : 'Show'} ${palName} profile`}
							aria-pressed={profileOpen}
							disabled={!onToggleProfile}
							onClick={onToggleProfile}
						/>
					}
				>
					<SlidersHorizontal aria-hidden="true" />
				</TooltipTrigger>
				<TooltipPopup>{profileOpen ? 'Hide profile' : 'Show profile'}</TooltipPopup>
			</Tooltip>
			{onComputer && (
				<>
					<Button
						variant="ghost-muted"
						size="icon-sm"
						aria-label={chatOpen ? 'Hide conversation panel' : 'Show conversation panel'}
						aria-pressed={chatOpen}
						disabled={busy || !onToggleChat}
						onClick={onToggleChat}
					>
						<PanelRightIcon aria-hidden="true" />
					</Button>
					<Button
						variant="ghost-muted"
						size="icon-sm"
						aria-label={floating ? 'Dock conversation panel' : 'Show floating conversation'}
						aria-pressed={floating}
						disabled={busy || !onToggleFloating}
						onClick={onToggleFloating}
					>
						<PictureInPicture2 aria-hidden="true" />
					</Button>
				</>
			)}
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							variant="ghost-muted"
							size="icon-sm"
							data-pal-computer-open=""
							aria-label={onComputer ? labels.closeComputer : labels.openComputer}
							aria-pressed={onComputer}
							disabled={busy || !(onComputer ? onCloseComputer : onOpenComputer)}
							onClick={onComputer ? onCloseComputer : onOpenComputer}
						/>
					}
				>
					{onComputer ? <XIcon aria-hidden="true" /> : <MonitorIcon aria-hidden="true" />}
				</TooltipTrigger>
				<TooltipPopup>{onComputer ? 'Close computer' : 'Open computer'}</TooltipPopup>
			</Tooltip>
			{children}
		</ConversationBar>
	)
}
