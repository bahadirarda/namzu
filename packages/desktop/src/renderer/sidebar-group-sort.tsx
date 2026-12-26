import { type KeyboardEvent, type ReactNode, useState } from 'react'
import {
	DEFAULT_SIDEBAR_VIEW,
	type SidebarFilter,
	type SidebarGroupBy,
	type SidebarSortBy,
	type SidebarView,
	sidebarViewAtDefaults,
	withSidebarSort,
} from '../shared/sidebar-sections.js'
import { CheckIcon, FilterIcon } from './icons.js'
import { filterLabels } from './sidebar-filter.js'
import { Button } from './ui/button.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import './sidebar-group-sort.css'

/** What the list below the Projects holds: recent conversations by state, or the archived ones. */
export type SidebarShow = SidebarFilter | 'archived'
const SHOW_LABELS: Record<SidebarShow, string> = { ...filterLabels, archived: 'Archived' }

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
 * "Group and sort": the one button on the Recents heading. Show (All, Needs you, Running, Archived),
 * Group by (Date, Project, None), Sort by (Last updated, Date created, Name), empty projects and, once
 * something differs from the default, a reset. Needs you and Running keep their own order: the popover
 * says so.
 */
export function SidebarGroupSortMenu({
	show,
	shows,
	onShow,
	view,
	onViewChange,
}: {
	show: SidebarShow
	/** The choices the host can serve. */
	shows: readonly SidebarShow[]
	onShow: (show: SidebarShow) => void
	view: SidebarView
	/** Absent when the host keeps no view; grouping and sorting are then not offered. */
	onViewChange?: (view: SidebarView) => void
}) {
	const [open, setOpen] = useState(false)
	const unusual = show !== 'all' || !sidebarViewAtDefaults(view)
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
					{shows.length > 0 && <div className="menu-caption">Show</div>}
					{shows.map((id) => (
						<Row key={id} role="menuitemradio" checked={show === id} onSelect={() => onShow(id)}>
							{SHOW_LABELS[id]}
						</Row>
					))}
					{onViewChange && (
						<>
							{shows.length > 0 && <div className="menu-separator" aria-hidden="true" />}
							<div className="menu-caption">Group by</div>
							{(Object.keys(GROUP_BY_LABELS) as SidebarGroupBy[]).map((id) => (
								<Row
									key={id}
									role="menuitemradio"
									checked={view.groupBy === id}
									onSelect={() => onViewChange({ ...view, groupBy: id })}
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
									onSelect={() => onViewChange(withSidebarSort(view, id))}
								>
									{SORT_BY_LABELS[id]}
								</Row>
							))}
							<div className="menu-separator" aria-hidden="true" />
							<Row
								role="menuitemcheckbox"
								checked={view.showEmptyFolders}
								onSelect={() => onViewChange({ ...view, showEmptyFolders: !view.showEmptyFolders })}
							>
								Show empty projects
							</Row>
						</>
					)}
					{unusual && (
						<>
							<div className="menu-separator" aria-hidden="true" />
							<button
								type="button"
								role="menuitem"
								className="menu-item sidebar-group-sort-row"
								onClick={(event) => {
									// The row leaves with the reset; the first row keeps the keyboard's place.
									event.currentTarget.parentElement?.querySelector('button')?.focus()
									onViewChange?.(DEFAULT_SIDEBAR_VIEW)
									if (show !== 'all') onShow('all')
								}}
							>
								<span className="menu-label">Reset to defaults</span>
							</button>
						</>
					)}
					{(show === 'needs-you' || show === 'running') && onViewChange && (
						<p className="sidebar-group-sort-note">
							Sorting applies to All. Needs you and Running keep their own order.
						</p>
					)}
				</div>
			</PopoverPopup>
		</Popover>
	)
}
