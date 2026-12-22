import { type KeyboardEvent, type ReactNode, useState } from 'react'
import {
	DEFAULT_SIDEBAR_VIEW,
	type SidebarGroupBy,
	type SidebarSortBy,
	type SidebarView,
	sidebarViewAtDefaults,
	withSidebarSort,
} from '../shared/sidebar-sections.js'
import { CheckIcon, FilterIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import './sidebar-group-sort.css'

export const GROUP_BY_LABELS: Record<SidebarGroupBy, string> = {
	date: 'Date',
	folder: 'Project',
	none: 'None',
}
export const SORT_BY_LABELS: Record<SidebarSortBy, string> = {
	updated: 'Last updated',
	created: 'Date created',
	name: 'Name',
}
export const AT_DEFAULTS_NOTE = 'Grouping and sorting are already at their defaults.'

function Row({
	role,
	checked,
	disabled,
	onSelect,
	children,
}: {
	role: 'menuitemradio' | 'menuitemcheckbox'
	checked: boolean
	disabled?: boolean
	onSelect: () => void
	children: ReactNode
}) {
	return (
		<button
			type="button"
			role={role}
			aria-checked={checked}
			disabled={disabled}
			className="menu-item sidebar-group-sort-row"
			onClick={onSelect}
		>
			<span className="menu-label">{children}</span>
			{checked && (
				<span className="menu-check" aria-hidden="true">
					<CheckIcon />
				</span>
			)}
		</button>
	)
}

/** Arrow keys walk the rows; Enter, Space or a click commits. */
function walk(event: KeyboardEvent<HTMLElement>) {
	if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
	const items = [
		...event.currentTarget.querySelectorAll<HTMLButtonElement>('button.sidebar-group-sort-row'),
	].filter((item) => !item.disabled)
	if (items.length === 0) return
	event.preventDefault()
	const at = items.indexOf(document.activeElement as HTMLButtonElement)
	const next =
		event.key === 'Home'
			? 0
			: event.key === 'End'
				? items.length - 1
				: event.key === 'ArrowDown'
					? (at + 1) % items.length
					: (at <= 0 ? items.length : at) - 1
	items[next]?.focus()
}

/**
 * "Group and sort": one button on the Recents heading. Group by (Date, Project, None), Sort by (Last
 * updated, Date created, Name) with its direction, Show (Empty projects) and a reset that is off while
 * everything is at its default. Needs you and Running keep their own order: the popover says so.
 */
export function SidebarGroupSortMenu({
	view,
	filtered,
	onChange,
}: {
	view: SidebarView
	/** The Needs you or Running filter is on: those lists keep their own order. */
	filtered: boolean
	onChange: (view: SidebarView) => void
}) {
	const [open, setOpen] = useState(false)
	const atDefaults = sidebarViewAtDefaults(view)
	const unusual = !atDefaults
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={
					<Button
						variant="ghost-muted"
						size="icon-xs"
						className="sidebar-group-sort-trigger"
						aria-label="Group and sort"
						data-group-sort-trigger
						data-changed={unusual || undefined}
					/>
				}
			>
				<FilterIcon aria-hidden="true" />
			</PopoverTrigger>
			<PopoverPopup
				side="bottom"
				align="end"
				padding="compact"
				className="sidebar-group-sort-popup"
			>
				<div
					role="menu"
					aria-label="Group and sort"
					className="sidebar-group-sort-panel"
					onKeyDown={walk}
				>
					<div className="menu-caption">Group by</div>
					{(Object.keys(GROUP_BY_LABELS) as SidebarGroupBy[]).map((id) => (
						<Row
							key={id}
							role="menuitemradio"
							checked={view.groupBy === id}
							onSelect={() => onChange({ ...view, groupBy: id })}
						>
							{GROUP_BY_LABELS[id]}
						</Row>
					))}
					<div className="menu-separator" aria-hidden="true" />
					<div className="menu-caption">Sort by</div>
					{(Object.keys(SORT_BY_LABELS) as SidebarSortBy[]).map((id) => (
						<Row
							key={id}
							role="menuitemradio"
							checked={view.sortBy === id}
							onSelect={() => onChange(withSidebarSort(view, id))}
						>
							{SORT_BY_LABELS[id]}
						</Row>
					))}
					<div className="menu-separator" aria-hidden="true" />
					<Row
						role="menuitemradio"
						checked={view.ascending}
						onSelect={() => onChange({ ...view, ascending: true })}
					>
						Ascending
					</Row>
					<Row
						role="menuitemradio"
						checked={!view.ascending}
						onSelect={() => onChange({ ...view, ascending: false })}
					>
						Descending
					</Row>
					<div className="menu-separator" aria-hidden="true" />
					<div className="menu-caption">Show</div>
					<Row
						role="menuitemcheckbox"
						checked={view.showEmptyFolders}
						onSelect={() => onChange({ ...view, showEmptyFolders: !view.showEmptyFolders })}
					>
						Empty projects
					</Row>
					<div className="menu-separator" aria-hidden="true" />
					<button
						type="button"
						role="menuitem"
						className="menu-item sidebar-group-sort-row"
						disabled={atDefaults}
						title={atDefaults ? AT_DEFAULTS_NOTE : undefined}
						onClick={() => onChange(DEFAULT_SIDEBAR_VIEW)}
					>
						<span className="menu-label">Reset to defaults</span>
					</button>
					{atDefaults && <p className="sidebar-group-sort-note">{AT_DEFAULTS_NOTE}</p>}
					{filtered && (
						<p className="sidebar-group-sort-note">
							Sorting applies to All. Needs you and Running keep their own order.
						</p>
					)}
				</div>
			</PopoverPopup>
		</Popover>
	)
}
