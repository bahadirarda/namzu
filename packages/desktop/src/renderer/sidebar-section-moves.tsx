import { Menu } from '@base-ui/react/menu'
import { useSyncExternalStore } from 'react'
import { type SidebarItemKind, movedIntoSection, sectionOf } from '../shared/sidebar-arrangement.js'
import { CheckIcon, ChevronRightIcon, FolderInputIcon, PlusIcon, XIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { arrangeSidebar, useSidebarArrangement } from './sidebar-arrangement-store.js'
import { FLOATING_PADDING } from './ui/floating.js'
import './conversation-actions-menu.css'

/** A name being asked for: of a new section and what goes into it, or of one being renamed. */
export type SectionNameAsk =
	| { kind: 'new'; item?: SectionItem }
	| { kind: 'rename'; sectionId: string }

export interface SectionItem {
	kind: SidebarItemKind
	id: string
	/** Takes a pinned conversation out of Pinned, so the section is where it is listed. */
	unpin?: () => void
}

let asked: SectionNameAsk | undefined
const listeners = new Set<() => void>()

export function askSectionName(next: SectionNameAsk | undefined): void {
	asked = next
	for (const listener of listeners) listener()
}

export function useSectionNameAsk(): SectionNameAsk | undefined {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		() => asked,
		() => undefined,
	)
}

/** Puts an item into a section, or back where it was when none is named. */
export function moveToSection(item: SectionItem, sectionId: string | undefined): void {
	if (sectionId !== undefined) item.unpin?.()
	arrangeSidebar((now) => movedIntoSection(now, sectionId, item.kind, [item.id]))
}

/** "Move to section" in the menu of a conversation or a project. */
export function SectionMoveMenu({ item }: { item: SectionItem }) {
	const arrangement = useSidebarArrangement()
	const current = sectionOf(arrangement, item.kind, item.id)
	return (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger className="conversation-actions-item">
				<FolderInputIcon aria-hidden="true" />
				<span className="conversation-actions-label">Move to section</span>
				<ChevronRightIcon className="conversation-actions-chevron" aria-hidden="true" />
			</Menu.SubmenuTrigger>
			<Menu.Portal>
				<Menu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="conversation-actions-positioner"
					sideOffset={MENU_OFFSET}
					alignOffset={-6}
				>
					<Menu.Popup className="conversation-actions-popup" aria-label="Move to section">
						<Menu.RadioGroup value={current?.id ?? ''}>
							{arrangement.sections.map((section) => (
								<Menu.RadioItem
									key={section.id}
									value={section.id}
									className="conversation-actions-item"
									onClick={() => moveToSection(item, section.id)}
								>
									<span className="conversation-actions-label" dir="auto">
										{section.name}
									</span>
									<Menu.RadioItemIndicator>
										<CheckIcon aria-hidden="true" />
									</Menu.RadioItemIndicator>
								</Menu.RadioItem>
							))}
						</Menu.RadioGroup>
						{current && (
							<Menu.Item
								className="conversation-actions-item"
								onClick={() => moveToSection(item, undefined)}
							>
								<XIcon aria-hidden="true" />
								<span className="conversation-actions-label">Remove from {current.name}</span>
							</Menu.Item>
						)}
						{arrangement.sections.length > 0 && (
							<Menu.Separator className="conversation-actions-separator" />
						)}
						<Menu.Item
							className="conversation-actions-item"
							onClick={() => askSectionName({ kind: 'new', item })}
						>
							<PlusIcon aria-hidden="true" />
							<span className="conversation-actions-label">New section</span>
						</Menu.Item>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.SubmenuRoot>
	)
}
