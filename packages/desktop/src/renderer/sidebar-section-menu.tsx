import { Menu } from '@base-ui/react/menu'
import { Fragment, type ReactNode, useRef } from 'react'
import { anotherMenuOpen } from './context-menu-rules.js'
import { MoreHorizontalIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'
import './conversation-actions-menu.css'

export interface SectionMenuEntry {
	id: string
	label: string
	icon?: ReactNode
	run: (event: { shiftKey: boolean }) => void
	destructive?: boolean
	/** A rule above it. */
	separated?: boolean
}

/** The "…" button on a sidebar section's heading. */
export function SidebarSectionMenu({
	label,
	entries,
}: {
	/** What the button is called: "More options for Projects". */
	label: string
	entries: readonly SectionMenuEntry[]
}) {
	// A chosen item may move the keyboard elsewhere, so the button does not take it back.
	const accepted = useRef(false)
	return (
		<Menu.Root
			onOpenChange={(open) => {
				if (open) accepted.current = false
			}}
		>
			<Menu.Trigger
				render={
					<Button
						variant="ghost-muted"
						size="icon-xs"
						className="sidebar-section-more"
						aria-label={label}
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
						finalFocus={() => !accepted.current && !anotherMenuOpen()}
					>
						{entries.map((entry) => (
							<Fragment key={entry.id}>
								{entry.separated && <Menu.Separator className="conversation-actions-separator" />}
								<Menu.Item
									className="conversation-actions-item"
									data-destructive={entry.destructive || undefined}
									onClick={(event) => {
										accepted.current = true
										entry.run(event)
									}}
								>
									{entry.icon}
									<span className="conversation-actions-label">{entry.label}</span>
								</Menu.Item>
							</Fragment>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}
