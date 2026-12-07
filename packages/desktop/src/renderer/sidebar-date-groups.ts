import type { ConversationView } from '../shared/protocol.js'
import { DEFAULT_SIDEBAR_VIEW, type SidebarView } from '../shared/sidebar-sections.js'
import { compareNames, conversationCreatedTime } from './conversation-order.js'

/**
 * Day buckets for the Recents list. Boundaries are local midnights built from the calendar date,
 * never by subtracting 24 hours, so a day that is 23 or 25 hours long (a clock change) still
 * starts and ends at midnight.
 */
export interface DayGroup<T> {
	/** Stable across renders, so a heading keeps its place while rows move. */
	key: string
	label: string
	rows: T[]
}

/** The start of the local day `offset` days from the day `now` falls on (negative is earlier). */
export function localDayStart(now: number, offset = 0): number {
	const date = new Date(now)
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime()
}

/** The first moment of the next local day: when the buckets change. */
export function nextLocalMidnight(now: number): number {
	return localDayStart(now, 1)
}

/** Today, Yesterday, the five days before them by date, then everything older. */
export function groupByDay<T>(
	rows: readonly T[],
	stamp: (row: T) => number,
	now: number,
	formatDate: (dayStart: number) => string = defaultDateLabel,
): DayGroup<T>[] {
	const starts = Array.from({ length: 7 }, (_, index) => localDayStart(now, -index))
	const groups: DayGroup<T>[] = starts.map((start, index) => ({
		key: index === 0 ? 'today' : index === 1 ? 'yesterday' : `day-${start}`,
		label: index === 0 ? 'Today' : index === 1 ? 'Yesterday' : formatDate(start),
		rows: [],
	}))
	const older: DayGroup<T> = { key: 'older', label: 'Older', rows: [] }
	for (const row of rows) {
		const time = stamp(row)
		// A time in the future (a clock that moved back) belongs to today; one we cannot read to Older.
		const index =
			Number.isFinite(time) && time > 0 ? starts.findIndex((start) => time >= start) : -1
		if (index === -1) older.rows.push(row)
		else groups[index]?.rows.push(row)
	}
	return [...groups, older].filter((group) => group.rows.length > 0)
}

function defaultDateLabel(dayStart: number): string {
	return new Date(dayStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export interface RecentSection {
	key: string
	label: string
	rows: ConversationView[]
}

/**
 * The Recents list as headed groups for the chosen view. Pinned conversations lead in their own
 * group under "date" and "folder"; "none" is one flat list with no headings (the caller leaves the
 * heading rows out when `label` is empty). `rows` arrive already in the chosen order.
 */
export function recentSections(
	rows: readonly ConversationView[],
	now: number,
	view: SidebarView = DEFAULT_SIDEBAR_VIEW,
	projects: ReadonlyMap<string, { name: string; isChat?: boolean }> = new Map(),
): RecentSection[] {
	if (view.groupBy === 'none') return [{ key: 'all', label: '', rows: [...rows] }]
	const pinned = rows.filter((item) => item.pinned)
	const rest = rows.filter((item) => !item.pinned)
	const lead = pinned.length > 0 ? [{ key: 'pinned', label: 'Pinned', rows: pinned }] : []
	if (view.groupBy === 'folder') return [...lead, ...folderGroups(rest, view, projects)]
	const days = groupByDay(
		rest,
		(item) =>
			view.sortBy === 'created' ? conversationCreatedTime(item) : Date.parse(item.updatedAt),
		now,
	)
	// Oldest first reads from the earliest day down; a name sort keeps the days as they fall.
	return [...lead, ...(view.ascending && view.sortBy !== 'name' ? days.reverse() : days)]
}

/** One group per project folder, titled with its name; the groups follow the name direction. */
function folderGroups(
	rows: readonly ConversationView[],
	view: SidebarView,
	projects: ReadonlyMap<string, { name: string; isChat?: boolean }>,
): RecentSection[] {
	const byProject = new Map<string, ConversationView[]>()
	for (const row of rows) {
		const list = byProject.get(row.projectId)
		if (list) list.push(row)
		else byProject.set(row.projectId, [row])
	}
	const groups = [...byProject].map(([projectId, list]) => {
		const project = projects.get(projectId)
		return {
			key: `folder:${projectId}`,
			label: project ? (project.isChat ? 'No project' : project.name) : 'Other',
			rows: list,
		}
	})
	groups.sort((left, right) => {
		const difference = compareNames(left.label, right.label)
		return difference !== 0 ? difference : left.key < right.key ? -1 : 1
	})
	// Folder titles read A to Z unless the person asked for names the other way round.
	return view.sortBy === 'name' && !view.ascending ? groups.reverse() : groups
}
