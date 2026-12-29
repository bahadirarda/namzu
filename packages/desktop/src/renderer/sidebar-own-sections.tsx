import { type DragEvent, type ReactNode, useState } from 'react'
import {
	SECTION_NAME_CHARS,
	type SidebarArrangement,
	type SidebarOwnSection,
	canAddSection,
	movedIntoSection,
	movedSectionBeside,
	sectionOf,
	withNewSection,
	withSection,
	withoutSection,
} from '../shared/sidebar-arrangement.js'
import { ConfirmRemovalDialog } from './confirm-removal-dialog.js'
import {
	ArrowDownIcon,
	ArrowUpIcon,
	ChevronRightIcon,
	PencilIcon,
	PlusIcon,
	TrashIcon,
} from './icons.js'
import { RenameConversationDialog } from './rename-conversation-dialog.js'
import { currentRowButton, handBack, projectRowButton } from './row-focus.js'
import { arrangeSidebar } from './sidebar-arrangement-store.js'
import { type CarriedItem, carriedOver, droppedItem } from './sidebar-carry.js'
import { useReorder } from './sidebar-reorder.js'
import { type SectionMenuEntry, SidebarSectionMenu } from './sidebar-section-menu.js'
import { askSectionName, moveToSection, useSectionNameAsk } from './sidebar-section-moves.js'
import { SidebarSection } from './sidebar-section.js'
import './sidebar-own-sections.css'

/** Dropping a sectioned item on the lists it came from takes it out of its section. */
export function sectionDropOut(arrangement: SidebarArrangement) {
	const out = (item: CarriedItem | undefined) =>
		item && sectionOf(arrangement, item.kind, item.id) ? item : undefined
	return {
		onDragOver: (event: DragEvent) => {
			const over = carriedOver(event)
			if (over === true || out(over)) event.preventDefault()
		},
		onDrop: (event: DragEvent) => {
			const item = out(droppedItem(event))
			if (!item) return
			event.preventDefault()
			moveToSection(item, undefined)
		},
	}
}

/** The sections the person made, above Projects. */
export function SidebarOwnSections({
	arrangement,
	body,
	shows,
	attention,
	unpin,
	onCollapseOthers,
}: {
	arrangement: SidebarArrangement
	/** The rows of a section; nothing when it has none to show. */
	body: (section: SidebarOwnSection) => ReactNode
	/** A folded section that is open for now, for what it has to show. */
	shows: (section: SidebarOwnSection) => boolean
	attention: (section: SidebarOwnSection) => {
		attention?: string
		waiting: boolean
	}
	/** Takes a dragged pinned conversation out of Pinned. */
	unpin: (conversationId: string) => void
	/** Folds the lists that are not among these sections. */
	onCollapseOthers: () => void
}) {
	const { sections } = arrangement
	const [deleting, setDeleting] = useState<SidebarOwnSection>()
	const [into, setInto] = useState<string>()
	const asked = useSectionNameAsk()
	const renaming =
		asked?.kind === 'rename'
			? sections.find((section) => section.id === asked.sectionId)
			: undefined
	const reorder = useReorder(
		'sections',
		sections.map((section) => section.id),
		(moved, target, after) =>
			arrangeSidebar((now) => movedSectionBeside(now, moved, target, after)),
	)
	const fold = (id: string, collapsed: boolean) =>
		arrangeSidebar((now) =>
			withSection(now, id, ({ collapsed: _was, ...section }) =>
				collapsed ? { ...section, collapsed: true } : section,
			),
		)
	const remove = (id: string) => arrangeSidebar((now) => withoutSection(now, id))
	const count = (section: SidebarOwnSection) =>
		section.conversations.length + section.projects.length
	return (
		<>
			{sections.map((section) => {
				const move = reorder(section.id)
				const takes = (item: CarriedItem | undefined) =>
					item && !section[item.kind].includes(item.id) ? item : undefined
				const entries: SectionMenuEntry[] = [
					{
						id: 'new',
						label: 'New section',
						icon: <PlusIcon aria-hidden="true" />,
						run: () => askSectionName({ kind: 'new' }),
					},
					{
						id: 'rename',
						label: 'Rename section',
						icon: <PencilIcon aria-hidden="true" />,
						run: () => askSectionName({ kind: 'rename', sectionId: section.id }),
					},
					{
						id: 'collapse-others',
						label: 'Collapse others',
						icon: <ChevronRightIcon aria-hidden="true" />,
						run: () => {
							arrangeSidebar((now) => ({
								...now,
								sections: now.sections.map(({ collapsed: _was, ...other }) =>
									other.id === section.id ? other : { ...other, collapsed: true },
								),
							}))
							onCollapseOthers()
						},
					},
					...(move?.up
						? [
								{
									id: 'up',
									label: 'Move up',
									icon: <ArrowUpIcon aria-hidden="true" />,
									run: move.up,
								},
							]
						: []),
					...(move?.down
						? [
								{
									id: 'down',
									label: 'Move down',
									icon: <ArrowDownIcon aria-hidden="true" />,
									run: move.down,
								},
							]
						: []),
					{
						id: 'delete',
						label: 'Delete section',
						icon: <TrashIcon aria-hidden="true" />,
						destructive: true,
						separated: true,
						// Shift takes an empty one away without asking.
						run: (event) =>
							event.shiftKey && count(section) === 0 ? remove(section.id) : setDeleting(section),
					},
				]
				return (
					<SidebarSection
						key={section.id}
						label={section.name}
						keyName={section.id}
						className="sidebar-own-section"
						headingClassName="sidebar-section-heading"
						collapsed={section.collapsed === true && !shows(section)}
						onCollapsedChange={(collapsed) => fold(section.id, collapsed)}
						{...attention(section)}
						sectionProps={{
							...move?.drop,
							'data-drop-into': into === section.id || undefined,
							onDragOver: (event) => {
								move?.drop.onDragOver(event)
								const over = carriedOver(event)
								if (over !== true && !takes(over)) return
								event.preventDefault()
								setInto(section.id)
							},
							onDragLeave: (event) => {
								move?.drop.onDragLeave(event)
								if (!event.currentTarget.contains(event.relatedTarget as Node | null))
									setInto(undefined)
							},
							onDrop: (event) => {
								move?.drop.onDrop(event)
								setInto(undefined)
								const item = takes(droppedItem(event))
								if (!item) return
								event.preventDefault()
								event.stopPropagation()
								moveToSection(
									{
										kind: item.kind,
										id: item.id,
										unpin: item.pinned ? () => unpin(item.id) : undefined,
									},
									section.id,
								)
							},
						}}
						headingProps={{
							...move?.drag,
							onKeyDown: move?.onKeyDown,
							onDoubleClick: () => askSectionName({ kind: 'rename', sectionId: section.id }),
						}}
						actions={
							<SidebarSectionMenu label={`More options for ${section.name}`} entries={entries} />
						}
					>
						{body(section) ?? <p className="sidebar-empty-note">Nothing here yet</p>}
					</SidebarSection>
				)
			})}
			{(asked?.kind === 'new' || renaming) && (
				<RenameConversationDialog
					heading={renaming ? 'Rename section' : 'New section'}
					fieldLabel="Section name"
					submitLabel={renaming ? 'Save' : 'Create section'}
					required
					maxLength={SECTION_NAME_CHARS}
					initialTitle={renaming?.name ?? ''}
					// Back to the row whose menu asked, wherever the new section has put it by now.
					returnFocus={() => {
						const item = asked?.kind === 'new' ? asked.item : undefined
						if (!item) return null
						return item.kind === 'projects'
							? handBack(projectRowButton(item.id))
							: currentRowButton(null, item.id)
					}}
					onClose={() => askSectionName(undefined)}
					onSave={async (name) => {
						if (renaming) {
							arrangeSidebar((now) => withSection(now, renaming.id, (old) => ({ ...old, name })))
							return
						}
						// With as many as are kept, nothing is moved for a section that would not be.
						if (!canAddSection(arrangement)) return
						const item = asked?.kind === 'new' ? asked.item : undefined
						const id = crypto.randomUUID()
						if (item) item.unpin?.()
						arrangeSidebar((now) => {
							const next = withNewSection(now, id, name)
							return item ? movedIntoSection(next, id, item.kind, [item.id]) : next
						})
					}}
				/>
			)}
			{deleting && (
				<ConfirmRemovalDialog
					title="Delete section?"
					description={`“${deleting.name}” will be removed. ${
						count(deleting) === 0
							? 'Nothing is in it.'
							: count(deleting) === 1
								? 'The 1 item in it is kept.'
								: `The ${count(deleting)} items in it are kept.`
					}`}
					actionLabel="Delete section"
					onConfirm={async () => remove(deleting.id)}
					onClose={() => setDeleting(undefined)}
					returnFocus={() => null}
				/>
			)}
		</>
	)
}
