/** The sidebar groups the person can fold away. Recents never folds; an old saved value is dropped. */
/**
 * `projectsKind` is the list of projects. `projects` was the Folders list that an older Namzu still
 * draws: its saved fold is kept as it was and nothing here reads it.
 */
export const SIDEBAR_SECTIONS = ['pals', 'projectsKind', 'projects'] as const
export type SidebarSectionId = (typeof SIDEBAR_SECTIONS)[number]

export type SidebarFilter = 'all' | 'needs-you' | 'running'

export function sidebarFilterFrom(value: unknown): SidebarFilter {
	return value === 'needs-you' || value === 'running' ? value : 'all'
}

export function isSidebarSection(value: unknown): value is SidebarSectionId {
	return typeof value === 'string' && (SIDEBAR_SECTIONS as readonly string[]).includes(value)
}

/**
 * The collapsed sections read back from saved state. Anything that is not a known section name
 * is dropped, so a missing, damaged or newer-version value leaves the section expanded instead
 * of costing the person the rest of the saved file.
 */
export function collapsedSectionsFrom(input: unknown): SidebarSectionId[] {
	if (!Array.isArray(input)) return []
	const known = new Set<SidebarSectionId>()
	for (const item of input) if (isSidebarSection(item)) known.add(item)
	return SIDEBAR_SECTIONS.filter((id) => known.has(id))
}

/** How the Recents list is split into headed groups: by the day, by project folder, or not at all. */
export type SidebarGroupBy = 'date' | 'folder' | 'none'
/** What the lists are ordered by: last activity, when the conversation started, or its name. */
export type SidebarSortBy = 'updated' | 'created' | 'name'

export const SIDEBAR_GROUP_BY: readonly SidebarGroupBy[] = ['date', 'folder', 'none']
export const SIDEBAR_SORT_BY: readonly SidebarSortBy[] = ['updated', 'created', 'name']

/** What the person chose in "Group and sort". Kept by main, so a restart brings it back. */
export interface SidebarView {
	groupBy: SidebarGroupBy
	sortBy: SidebarSortBy
	/** Oldest or A to Z first. Newest first is the default for dates, A to Z for names. */
	ascending: boolean
	/** Projects with no conversations stay in the Projects list. */
	showEmptyFolders: boolean
}

export const DEFAULT_SIDEBAR_VIEW: SidebarView = {
	groupBy: 'date',
	sortBy: 'updated',
	ascending: false,
	showEmptyFolders: true,
}

/**
 * A saved view read back. Every field that is missing or not a known value falls back to its own
 * default, so a damaged or newer-version value costs only that choice.
 */
export function sidebarViewFrom(value: unknown): SidebarView {
	const input =
		typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
	const groupBy = SIDEBAR_GROUP_BY.find((item) => item === input.groupBy)
	const sortBy = SIDEBAR_SORT_BY.find((item) => item === input.sortBy)
	return {
		groupBy: groupBy ?? DEFAULT_SIDEBAR_VIEW.groupBy,
		sortBy: sortBy ?? DEFAULT_SIDEBAR_VIEW.sortBy,
		ascending:
			typeof input.ascending === 'boolean' ? input.ascending : DEFAULT_SIDEBAR_VIEW.ascending,
		showEmptyFolders:
			typeof input.showEmptyFolders === 'boolean'
				? input.showEmptyFolders
				: DEFAULT_SIDEBAR_VIEW.showEmptyFolders,
	}
}

export function sidebarViewAtDefaults(view: SidebarView): boolean {
	return (
		view.groupBy === DEFAULT_SIDEBAR_VIEW.groupBy &&
		view.sortBy === DEFAULT_SIDEBAR_VIEW.sortBy &&
		view.ascending === DEFAULT_SIDEBAR_VIEW.ascending &&
		view.showEmptyFolders === DEFAULT_SIDEBAR_VIEW.showEmptyFolders
	)
}

/** Choosing a sort sets its natural direction: A to Z for names, newest first for dates. */
export function withSidebarSort(view: SidebarView, sortBy: SidebarSortBy): SidebarView {
	return sortBy === view.sortBy ? view : { ...view, sortBy, ascending: sortBy === 'name' }
}
