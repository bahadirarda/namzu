import {
	Fragment,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import type { BackgroundWorkStatus } from '../shared/background-work-protocol.js'
import type { ProjectIcon } from '../shared/project-settings-protocol.js'
import type { ThreadState } from '../shared/projection.js'
import type { ConversationView, ProjectView } from '../shared/protocol.js'
import {
	DEFAULT_SIDEBAR_VIEW,
	type SidebarFilter,
	type SidebarSectionId,
	type SidebarView,
} from '../shared/sidebar-sections.js'
import type { TerminalTabView } from '../shared/terminal-tabs.js'
import { NEW_PROJECT_LABEL } from './add-project-menu.js'
import { ArchivedThreadRow } from './archived-thread-row.js'
import { useCommandShortcuts } from './command-shortcuts-context.js'
import type { ConversationBatchAction } from './conversation-actions.js'
import {
	compareConversationBy,
	compareConversationOrder,
	compareNames,
} from './conversation-order.js'
import {
	ArchiveIcon,
	FolderIcon,
	FolderOpenIcon,
	LoaderCircleIcon,
	PinIcon,
	PlusIcon,
	RefreshIcon,
	SearchIcon,
	ShieldQuestionIcon,
	SquarePenIcon,
	XIcon,
} from './icons.js'
import { useOverviewRowOn } from './overview-setting.js'
import { ProjectIconGlyph } from './project-icon-picker.js'
import { ProjectContextMenu, ProjectMoreMenu } from './project-row-actions.js'
import {
	type ProjectAttention,
	type ProjectAttentionKind,
	type ProjectCardModel,
	archivableChats,
	openFolderLabel,
	pinnedFirst,
	projectAttention,
	projectCardModel,
	projectChats,
} from './project-row-model.js'
import { openProjectSettings } from './project-settings-open.js'
import { useNeedsYouThreads, useRunningThreads } from './project-thread-counts.js'
import { useSchedule } from './schedule-store.js'
import { withWaitingRuns } from './scheduled-run-ask-model.js'
import { searchShortcutLabel } from './search-shortcut.js'
import {
	type ArchiveLoad,
	type ArchiveView,
	archiveEmptyText,
	archiveHeading,
	archiveSectionVisible,
	archiveToggleLabel,
	nextArchiveView,
} from './sidebar-archive.js'
import { recentSections } from './sidebar-date-groups.js'
import {
	type SidebarSelection,
	filterLabels,
	filterSidebarRows,
	nextSidebarFilter,
	selectSidebarRow,
} from './sidebar-filter.js'
import { SidebarGroupSortMenu } from './sidebar-group-sort.js'
import { createSidebarListMotion } from './sidebar-motion.js'
import { ProjectRowWithCard } from './sidebar-project-hover-card.js'
import {
	conversationWaits,
	conversationsAttention,
	hasVisibleBackgroundWork,
} from './sidebar-section-attention.js'
import { SidebarSection } from './sidebar-section.js'
import { useStatusMarks } from './status-marks.js'
import { TerminalBadge, TerminalMark, terminalStatusText } from './terminal-pane.js'
import { ThreadCard, type ThreadRowActions } from './thread-card.js'
import { Button } from './ui/button.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { useLocalDay } from './use-local-day.js'
import { SidebarWordmark } from './wordmark.js'
import './sidebar-navigation.css'

export type Appearance = 'system' | 'light' | 'dark'
export type ConversationCollection = 'projects' | 'recents'

/** The archived view of the Recents section: what the host lists and what the rows can do. */
export interface SidebarArchive {
	view: ArchiveView
	onViewChange: (view: ArchiveView) => void
	/** Shows the archived list from a menu item elsewhere, and moves focus onto it. */
	onShowArchived: () => void
	load: ArchiveLoad
	/** Reads the archive again after a failed read. */
	onRetry: () => void
	/** Id of the conversation being restored, or an empty string. */
	restoringId: string
	onRestore: (view: ConversationView) => void
	onDelete?: (view: ConversationView, trigger: HTMLElement) => void
	onMore?: () => void
	loadingMore?: boolean
	/** Archived conversations remembered from the last run, so the section is there on the first frame. */
	rememberedCount?: number
}
/** The rows a project's list shows before "Show more": the first five, the open one, and any busy. */
function visibleProjectRows(
	rows: readonly ConversationView[],
	options: {
		sessionId: string
		threads: Record<string, ThreadState>
		backgroundWork?: Readonly<Record<string, BackgroundWorkStatus>>
	},
): ConversationView[] {
	return rows.filter(
		(item, index) =>
			index < 5 ||
			item.id === options.sessionId ||
			options.threads[item.id]?.running ||
			hasVisibleBackgroundWork(item, options.backgroundWork?.[item.id]),
	)
}
const NO_PINS: ReadonlySet<string> = new Set()
/** How many rows Recents starts with, and how many more each "Show more" reveals. */
const RECENTS_SHOWN = 10
const RECENTS_STEP = 20

export function Sidebar({
	projects,
	conversations,
	projectId,
	sessionId,
	conversationCollection,
	threads: liveThreads,
	backgroundWork,
	open,
	opening,
	onClose,
	onSearch,
	collapsed,
	onCreateProject,
	onNewConversation,
	newActive,
	onProject,
	onConversation,
	rowActions,
	onRemoveProject,
	onRenameProject,
	onEditProject,
	onPinProject,
	pinnedFolders,
	onArchiveProjectChats,
	onRestartProject,
	onLocateProject,
	onOpenProjectFolder,
	archive,
	filter = 'all',
	onFilterChange,
	view = DEFAULT_SIDEBAR_VIEW,
	onViewChange,
	onBatch,
	onMove,
	pals,
	terminals = [],
	activeTerminalId,
	onTerminal,
	onCloseTerminal,
	projectsLoaded = true,
	collapsedSections,
	onSectionCollapsedChange,
	initialExpandedProjects,
	onExpandedProjectsChange,
	quietMotion,
	startSettled,
	unread,
	foot,
	projectsRow,
	scheduled,
	projectIcons,
	olderProjects = NO_PINS,
	onShowOlder,
	loadingOlder,
}: {
	/** Projects with conversations older than the ones in `conversations`. */
	olderProjects?: ReadonlySet<string>
	/** Lists the next older conversations of these projects. */
	onShowOlder?: (projectIds: readonly string[]) => Promise<void>
	loadingOlder?: boolean
	/** The icon each project chose, by project id; a project without one shows the default. */
	projectIcons?: ReadonlyMap<string, ProjectIcon>
	/** The controls the rail holds while the sidebar is collapsed: Settings and the update button. */
	foot?: ReactNode
	/** The Scheduled row, drawn in the top navigation group, right after New conversation. */
	/** The Projects page row, drawn directly under Search. */
	projectsRow?: ReactNode
	scheduled?: ReactNode
	/** False until the first list of projects has arrived; the empty hint waits for it. */
	projectsLoaded?: boolean
	activeProject?: ProjectView
	projects: ProjectView[]
	conversations: ConversationView[]
	projectId: string
	sessionId: string
	conversationCollection: ConversationCollection
	threads: Record<string, ThreadState>
	backgroundWork?: Readonly<Record<string, BackgroundWorkStatus>>
	open: boolean
	opening: boolean
	onClose: () => void
	onSearch: () => void
	collapsed: boolean
	onCreateProject?: () => void
	onNewConversation: () => void
	/** The new conversation screen is the one in the main area. */
	newActive?: boolean
	onProject: (id: string) => void
	onConversation: (view: ConversationView, collection: ConversationCollection) => void
	rowActions?: ThreadRowActions
	/** Absent when the host cannot remove a project; the hover button and menu are then not offered. */
	onRemoveProject?: (project: ProjectView, trigger: HTMLElement | null) => void
	/** Absent when the host cannot rename a project; Edit then has nothing to fall back on. */
	onRenameProject?: (project: ProjectView, trigger: HTMLElement | null) => void
	/** Opens the Edit project dialog; absent falls back to Rename, and without both the menu has no Edit. */
	onEditProject?: (project: ProjectView, trigger: HTMLElement | null) => void
	/** Pins a project to the top of the list or takes it off; absent when the host keeps no pins. */
	onPinProject?: (project: ProjectView, pinned: boolean) => void
	/** The project folders pinned to the top. */
	pinnedFolders?: ReadonlySet<string>
	/** Asks to archive every chat of a project (the caller confirms); absent hides the menu item. */
	onArchiveProjectChats?: (
		project: ProjectView,
		trigger: HTMLElement | null,
		chats: { total: number; running: number },
	) => void
	onRestartProject?: (id: string) => void
	/** Absent when the host cannot relink a project; a missing folder then offers only Remove. */
	onLocateProject?: (project: ProjectView) => void
	/** Absent when the host cannot show a folder in the file manager. */
	onOpenProjectFolder?: (project: ProjectView) => void
	/** Absent when the host keeps no archive; the archive button and the Archived entries are then not offered. */
	archive?: SidebarArchive
	filter?: SidebarFilter
	onFilterChange?: (filter: SidebarFilter) => void
	/** How Recents and Projects are grouped and ordered; absent keeps the defaults and hides the menu. */
	view?: SidebarView
	onViewChange?: (view: SidebarView) => void
	onBatch?: (action: ConversationBatchAction, rows: ConversationView[]) => Promise<void>
	/** Opens the project picker for the selected rows; resolves true once they moved, so the selection clears. */
	onMove?: (rows: ConversationView[]) => Promise<boolean>
	pals?: ReactNode
	/** Open terminal tabs; each is listed under its project with a terminal mark. */
	terminals?: readonly TerminalTabView[]
	activeTerminalId?: string
	onTerminal?: (tab: TerminalTabView) => void
	onCloseTerminal?: (tab: TerminalTabView) => void
	/** Sections the person folded away; absent keeps each section's state inside the sidebar. */
	collapsedSections?: ReadonlySet<SidebarSectionId>
	onSectionCollapsedChange?: (id: SidebarSectionId, collapsed: boolean) => void
	/** Projects that are open in the very first render, so no panel opens after the first paint. */
	initialExpandedProjects?: readonly string[]
	/** Told which projects are open, for the next start's first frame. */
	onExpandedProjectsChange?: (ids: string[]) => void
	/** True while rows change because data arrived, not because a person acted: nothing slides. */
	quietMotion?: () => boolean
	/** True once every project has answered; until then remembered rows may stand in for live ones. */
	startSettled?: boolean
	/** Conversations with a finished turn nobody has looked at; main owns this set. */
	unread?: ReadonlySet<string>
}) {
	// A scheduled run that waits is marked like a thread that waits.
	const schedule = useSchedule(typeof window === 'undefined' ? undefined : window.namzu)
	const threads = useMemo(
		() => withWaitingRuns(liveThreads, schedule.jobs?.jobs),
		[liveThreads, schedule.jobs],
	)
	const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>(() =>
		Object.fromEntries((initialExpandedProjects ?? []).map((id) => [id, false])),
	)
	// A panel that is open from the first frame appears open. Travel is for a person's own click.
	// A panel animates its height only once the person has used that project's own toggle.
	const [travelling, setTravelling] = useState<ReadonlySet<string>>(() => new Set())
	const panelTravels = (id: string) =>
		setTravelling((current) => (current.has(id) ? current : new Set(current).add(id)))
	const expandedKey = Object.entries(collapsedProjects)
		.filter(([, folded]) => folded === false)
		.map(([id]) => id)
		.sort()
		.join('\n')
	useEffect(() => {
		onExpandedProjectsChange?.(expandedKey ? expandedKey.split('\n') : [])
	}, [expandedKey, onExpandedProjectsChange])
	const [expandedLists, setExpandedLists] = useState<Record<string, boolean>>({})
	const [recentShown, setRecentShown] = useState(RECENTS_SHOWN)
	const newConversationDisabled = opening
	const sectionProps = (id: SidebarSectionId) => ({
		collapsed: collapsedSections?.has(id),
		onCollapsedChange: onSectionCollapsedChange
			? (next: boolean) => onSectionCollapsedChange(id, next)
			: undefined,
	})
	const sectionAttention = (list: typeof groups) => {
		const rows = list.flatMap((group) => group.rows)
		return (
			conversationsAttention(rows, threads, backgroundWork, unread) ??
			(rows.some((row) => threads[row.id]?.error) ? 'A conversation needs attention' : undefined)
		)
	}
	const marksOn = useStatusMarks()
	// The remembered choice until the settings arrive, so the first frame lists what the next one will.
	const settingOn = useOverviewRowOn()
	// The chat of a project has no row of its own while the Overview is on: the project's row opens it.
	// With the Overview off the chat stays in the list.
	const hideProjectChat = settingOn
	const order = compareConversationBy(view)
	const listRows = (rows: readonly ConversationView[]) =>
		hideProjectChat ? rows.filter((item) => item.overview !== true) : [...rows]
	const projectsByView =
		view.sortBy === 'name'
			? [...projects.filter((project) => !project.isChat)].sort(
					(left, right) =>
						compareNames(left.name, right.name) * (view.ascending ? 1 : -1) ||
						(left.id < right.id ? -1 : 1),
				)
			: projects.filter((project) => !project.isChat)
	const groups = pinnedFirst(projectsByView, pinnedFolders ?? NO_PINS)
		.map((project) => ({
			project,
			rows: sortedForView(
				conversations.filter((item) => item.projectId === project.id),
				view,
				order,
			),
		}))
		.filter(
			({ project, rows }) =>
				view.showEmptyFolders ||
				rows.length > 0 ||
				project.missing ||
				project.id === (projectId ?? ''),
		)
	const noProjectNote = groups.length === 0 && (projectsLoaded || projects.length > 0)
	const projectById = new Map(projects.map((project) => [project.id, project]))
	const candidates = [...new Map(conversations.map((item) => [item.id, item])).values()]
		.filter((item) => projectById.has(item.projectId) && !projectById.get(item.projectId)?.missing)
		.sort(compareConversationOrder)
	// Recents holds every conversation, also one a project's list shows, so nothing folded, unfolded
	// or shown with "Show more" under Projects changes it. With the Overview on, a project's chat is
	// not a row here either: the project's row opens it.
	const listed = listRows(candidates)
	// Recents leads with a Pinned group unless it is filtered or ungrouped.
	const pinnedGroup = filter === 'all' && view.groupBy !== 'none'
	const recent =
		filter === 'all'
			? listed.filter(
					(item, index) =>
						index < recentShown ||
						(pinnedGroup && item.pinned) ||
						// The open one stays past the cut only when no project row is what opened it.
						(item.id === sessionId &&
							(conversationCollection === 'recents' || projectById.get(item.projectId)?.isChat)) ||
						threads[item.id]?.running ||
						hasVisibleBackgroundWork(item, backgroundWork?.[item.id]),
				)
			: filterSidebarRows(candidates, filter, threads, unread)
	const olderRecents = onShowOlder
		? projects.filter((project) => olderProjects.has(project.id)).map((project) => project.id)
		: []
	const hiddenRecents = filter === 'all' && recent.length < listed.length
	const moreRecents = hiddenRecents || (filter === 'all' && olderRecents.length > 0)
	const showMoreRecents = async () => {
		if (!hiddenRecents) await onShowOlder?.(olderRecents)
		setRecentShown((shown) => shown + RECENTS_STEP)
	}
	// Which rows Recents holds follows recency; the sort the person chose orders those rows.
	const recentRows = filter === 'all' ? [...recent].sort(order) : recent
	const archiveView = archive?.view ?? 'recents'
	// A conversation in the Pinned group is listed there only. Where no such group is drawn, it stays
	// under its project.
	const pinnedApart = pinnedGroup && archiveView === 'recents'
	// The ones that group really draws, so a project's row does not speak for them a second time. A
	// project's own chat is not among them while the Overview is on, though it may be pinned.
	const pinnedShown = new Set(
		pinnedApart ? recent.filter((item) => item.pinned).map((item) => item.id) : [],
	)
	const previousView = useRef(archiveView)
	const swapped = useRef(false)
	if (previousView.current !== archiveView) swapped.current = true
	// An archived conversation of a project that is gone or missing has nowhere to return to.
	const archiveRows =
		archive?.load.status === 'ready'
			? archive.load.rows.filter((item) => {
					const project = projectById.get(item.projectId)
					return project && !project.missing
				})
			: []
	// Until the archive has been read, the count from the last run decides whether the section is there.
	const archivedKnown =
		archive?.load.status === 'ready' ? archiveRows.length : (archive?.rememberedCount ?? 0)
	const [selection, setSelection] = useState<SidebarSelection>({ ids: new Set() })
	const [batchBusy, setBatchBusy] = useState(false)
	useEffect(() => {
		if (previousView.current !== archiveView) setSelection({ ids: new Set() })
		previousView.current = archiveView
	}, [archiveView])
	const clearSelection = () => setSelection({ ids: new Set() })
	// Which list the selection's anchor row is in: one conversation can have a row in both.
	const anchorInRecents = useRef(false)
	const selectRow = (id: string, row: Element | null, range?: readonly string[]) => {
		if (batchBusy) return
		anchorInRecents.current = inRecents(row)
		setSelection((current) => {
			const start =
				range && !current.anchor && range.includes(sessionId)
					? { ids: current.ids, anchor: sessionId }
					: current
			return selectSidebarRow(start, id, range)
		})
	}
	const checkbox: RowCheckbox = (view) =>
		selection.ids.size > 0 && (
			<input
				type="checkbox"
				className="sidebar-selection-checkbox"
				aria-label={`Select ${view.title}`}
				checked={selection.ids.has(view.id)}
				disabled={batchBusy}
				onChange={(event) => selectRow(view.id, event.currentTarget)}
			/>
		)
	const selected = (archiveView === 'archived' ? archiveRows : candidates).filter((row) =>
		selection.ids.has(row.id),
	)
	const runBatch = async (action: ConversationBatchAction) => {
		if (!onBatch || batchBusy || selected.length === 0) return
		setBatchBusy(true)
		try {
			await onBatch(action, selected)
			clearSelection()
		} finally {
			setBatchBusy(false)
		}
	}
	const runMove = async () => {
		if (!onMove || batchBusy || selected.length === 0) return
		setBatchBusy(true)
		try {
			if (await onMove(selected)) clearSelection()
		} finally {
			setBatchBusy(false)
		}
	}
	const changeFilter = (next: SidebarFilter) => {
		clearSelection()
		onFilterChange?.(next)
	}
	const emptyText =
		archiveView === 'recents' && filter !== 'all'
			? recent.length === 0
				? filter === 'needs-you'
					? 'Nothing needs you.'
					: 'Nothing is running.'
				: ''
			: archive
				? archiveEmptyText({
						view: archiveView,
						load:
							archive.load.status === 'ready'
								? { ...archive.load, rows: archiveRows }
								: archive.load,
						recents: recent.length,
					})
				: ''
	const activeProjectId = sessionId
		? (conversations.find((item) => item.id === sessionId)?.projectId ?? projectId)
		: projectId
	useLayoutEffect(() => {
		if (!activeProjectId || (sessionId && conversationCollection === 'recents')) return
		setCollapsedProjects((current) =>
			current[activeProjectId] !== false ? { ...current, [activeProjectId]: false } : current,
		)
	}, [activeProjectId, sessionId, conversationCollection])
	const shortcuts = useCommandShortcuts()
	const searchKeys = searchShortcutLabel(shortcuts)
	// Something of the person's is in it, or a reply is on its way: what a row alone does not say.
	const written = (id: string) =>
		Boolean(
			threads[id]?.running ||
				threads[id]?.messages.some((message) => message.role === 'user' && !message.unsent),
		)
	// A project is open while its own chat is in front, or its home with no conversation in it.
	const projectIsOpen = (project: ProjectView, rows: readonly ConversationView[]) =>
		(hideProjectChat && rows.some((item) => item.overview === true && item.id === sessionId)) ||
		(!sessionId && projectId === project.id)
	const renderGroup = ({ project, rows }: { project: ProjectView; rows: ConversationView[] }) => {
		if (project.missing)
			return (
				<MissingProjectRow
					key={project.id}
					project={project}
					onLocate={onLocateProject}
					onRemove={onRemoveProject}
				/>
			)
		const listed = listRows(rows).filter((item) => !(pinnedApart && item.pinned))
		// A conversation with a row on screen carries its own mark; the project's row speaks only for
		// the others: all but the pinned while folded, else those behind "Show more" or without a row.
		const folded = collapsedProjects[project.id] !== false
		const onScreen = new Set(
			folded
				? []
				: expandedLists[project.id]
					? listed
					: visibleProjectRows(listed, { sessionId, threads, backgroundWork }),
		)
		const unseen = rows.filter((item) => !onScreen.has(item) && !pinnedShown.has(item.id))
		const mark = projectAttention(unseen, threads, unread, marksOn)
		return (
			<Collapsible
				key={project.id}
				className="sidebar-project-group"
				data-project-group={project.id}
				data-sidebar-key={`project:${project.id}`}
				open={collapsedProjects[project.id] === false}
				onOpenChange={(expanded) => {
					panelTravels(project.id)
					setCollapsedProjects((current) => ({
						...current,
						[project.id]: !expanded,
					}))
				}}
			>
				<ProjectHeading
					project={project}
					selected={projectIsOpen(project, rows)}
					pinned={pinnedFolders?.has(project.path) ?? false}
					attention={projectAttention(rows, threads, unread, marksOn)}
					chats={{
						count: projectChats(rows, project.id, written).length,
						total: archivableChats(rows, project.id, written).length,
						more: olderProjects.has(project.id),
						running: archivableChats(rows, project.id, written).filter(
							(row) => threads[row.id]?.running,
						).length,
					}}
					onRemoveProject={onRemoveProject}
					onEditProject={onEditProject ?? onRenameProject}
					onPinProject={onPinProject}
					onArchiveChats={onArchiveProjectChats}
					onRestartProject={onRestartProject}
					onOpenProjectFolder={onOpenProjectFolder}
					onOpenArchived={archive?.onShowArchived}
				>
					{({ menuOpen, card }) => (
						<>
							<CollapsibleTrigger
								aria-label={`${collapsedProjects[project.id] === false ? 'Collapse' : 'Expand'} ${project.name} conversations`}
								render={
									<Button variant="ghost-muted" size="icon-xs" className="sidebar-project-toggle" />
								}
							>
								{project.kind === 'project' || projectIcons?.has(project.id) ? (
									<span
										className="sidebar-project-tile"
										data-sidebar-project-tile
										aria-hidden="true"
									>
										<ProjectIconGlyph
											icon={projectIcons?.get(project.id)}
											kind={project.kind ?? 'folder'}
											size={16}
										/>
									</span>
								) : (
									<span className="sidebar-project-folder" aria-hidden="true">
										<FolderIcon className="sidebar-project-folder-closed" />
										<FolderOpenIcon className="sidebar-project-folder-open" />
									</span>
								)}
							</CollapsibleTrigger>
							<ProjectRowWithCard
								model={card}
								menuOpen={menuOpen}
								onPin={onPinProject ? () => onPinProject(project, !card.pinned) : undefined}
								onEdit={
									(onEditProject ?? onRenameProject)
										? () =>
												(onEditProject ?? onRenameProject)?.(
													project,
													document.querySelector<HTMLElement>(
														`[data-project-group="${project.id}"] .project-row`,
													),
												)
										: undefined
								}
								className="project-row"
								aria-label={`Open ${project.name}`}
								// Names nothing while the row has no mark.
								aria-describedby={projectAttentionId(project.id)}
								aria-current={projectIsOpen(project, rows) ? 'page' : undefined}
								onClick={() => {
									panelTravels(project.id)
									setCollapsedProjects((current) => ({
										...current,
										[project.id]: false,
									}))
									onProject(project.id)
								}}
							>
								<span className="sidebar-project-name" dir="auto">
									{project.name}
								</span>
								{card.pinned && <PinIcon className="sidebar-project-pin" aria-hidden="true" />}
								<ProjectMark projectId={project.id} attention={mark} />
							</ProjectRowWithCard>
						</>
					)}
				</ProjectHeading>
				<CollapsiblePanel className="sidebar-project-panel" instant={!travelling.has(project.id)}>
					<TerminalList
						tabs={terminals.filter((tab) => tab.projectId === project.id)}
						project={project}
						activeId={activeTerminalId}
						onOpen={onTerminal}
						onClose={onCloseTerminal}
					/>
					<ThreadList
						rows={listed}
						project={project}
						threads={threads}
						backgroundWork={backgroundWork}
						unread={unread}
						sessionId={sessionId}
						active={conversationCollection === 'projects'}
						expanded={Boolean(expandedLists[project.id])}
						onExpandedChange={(expanded) =>
							setExpandedLists((current) => ({
								...current,
								[project.id]: expanded,
							}))
						}
						onConversation={(view) => onConversation(view, 'projects')}
						checkbox={checkbox}
						rowActions={rowActions}
						quietMotion={quietMotion}
						older={Boolean(onShowOlder) && olderProjects.has(project.id)}
						loadingOlder={loadingOlder}
						onShowOlder={() => void onShowOlder?.([project.id])}
					/>
				</CollapsiblePanel>
			</Collapsible>
		)
	}

	return (
		<>
			{open && (
				<button type="button" className="scrim" aria-label="Close sidebar" onClick={onClose} />
			)}
			<aside
				id="namzu-sidebar"
				className={`sidebar ${open ? 'open' : ''}`}
				data-app-sidebar
				data-start-settled={startSettled ? 'true' : 'false'}
				inert={collapsed && !open}
				aria-hidden={collapsed && !open}
				aria-label="Projects and conversations"
				data-selecting={selection.ids.size > 0 || undefined}
				onClickCapture={(event) => {
					if (!onBatch || !(event.target instanceof Element)) return
					const row = event.target.closest<HTMLElement>('.sidebar-conversation-button')
					const id = row?.closest<HTMLElement>('[data-thread-item]')?.dataset.sessionId
					if (!id || !(selection.ids.size || event.shiftKey || event.ctrlKey || event.metaKey))
						return
					event.preventDefault()
					event.stopPropagation()
					const anchor = selection.anchor
						? { id: selection.anchor, inRecents: anchorInRecents.current }
						: { id: sessionId, inRecents: conversationCollection === 'recents' }
					selectRow(
						id,
						row,
						event.shiftKey ? rangeIds(event.currentTarget, anchor, row) : undefined,
					)
				}}
				onKeyDownCapture={(event) => {
					if (event.key === 'Escape' && selection.ids.size > 0) {
						event.preventDefault()
						event.stopPropagation()
						const row =
							event.target instanceof Element ? event.target.closest('[data-thread-item]') : null
						clearSelection()
						const focus =
							row?.querySelector<HTMLElement>('.sidebar-conversation-button') ??
							event.currentTarget.querySelector<HTMLElement>('.sidebar-new-conversation')
						focus?.focus()
					}
					if (
						!onBatch ||
						event.key !== ' ' ||
						!(event.ctrlKey || event.metaKey || event.shiftKey) ||
						!(event.target instanceof Element) ||
						!event.target.matches('.sidebar-conversation-button')
					)
						return
					const id = event.target.closest<HTMLElement>('[data-thread-item]')?.dataset.sessionId
					if (!id) return
					event.preventDefault()
					event.stopPropagation()
					selectRow(id, event.target)
				}}
			>
				<div className="sidebar-chrome relative flex shrink-0 items-center gap-2 px-3 md:px-0">
					<SidebarWordmark />
					<Button
						variant="ghost-muted"
						size="icon-xs"
						className="sidebar-close"
						aria-label="Close sidebar"
						onClick={onClose}
					>
						<XIcon />
					</Button>
				</div>
				<button
					type="button"
					className="sidebar-new-conversation"
					aria-current={newActive ? 'page' : undefined}
					onClick={onNewConversation}
					disabled={newConversationDisabled}
				>
					<SquarePenIcon aria-hidden="true" />
					New conversation
				</button>
				<button
					type="button"
					className="sidebar-search-row"
					data-sidebar-search
					aria-label="Search"
					aria-keyshortcuts="Control+k Meta+k"
					onClick={onSearch}
				>
					<SearchIcon aria-hidden="true" />
					<span className="sidebar-search-name">Search</span>
					{searchKeys && <kbd className="sidebar-search-keys">{searchKeys}</kbd>}
				</button>
				{projectsRow}
				{scheduled}
				<div className="sidebar-scroll">
					{pals}
					<SidebarSection
						label="Projects"
						ariaLabel="Projects"
						headingClassName="sidebar-section-heading"
						onAttention={() => {
							changeFilter('needs-you')
							archive?.onViewChange('recents')
						}}
						{...sectionProps('projectsKind')}
						attention={sectionAttention(groups)}
						waiting={groups.some((group) =>
							group.rows.some((row) => conversationWaits(threads[row.id])),
						)}
						actions={
							<Button
								variant="ghost-muted"
								size="icon-xs"
								className="sidebar-add-project"
								aria-label={NEW_PROJECT_LABEL}
								title={NEW_PROJECT_LABEL}
								disabled={opening || !onCreateProject}
								// The note in an empty list names this button.
								data-keep={noProjectNote || undefined}
								onClick={onCreateProject}
							>
								<PlusIcon aria-hidden="true" />
							</Button>
						}
					>
						<nav className="conversations sidebar-project-navigation" aria-label="Projects">
							{groups.map(renderGroup)}
							{noProjectNote && (
								<p className="sidebar-empty-note" data-sidebar-projects-empty>
									Use + to add a project.
								</p>
							)}
							{groups.length === 0 && !noProjectNote && (
								<output className="sidebar-skeleton" aria-busy="true">
									<span className="sr-only">Loading projects</span>
								</output>
							)}
						</nav>
					</SidebarSection>
					{(filter !== 'all' ||
						archiveSectionVisible({
							view: archiveView,
							recents: onFilterChange ? candidates.length : recent.length,
							archived: archivedKnown,
						})) && (
						<section
							className="sidebar-recents"
							aria-label={
								archiveView === 'archived' ? 'Archived conversations' : 'Recent conversations'
							}
							data-archive-view={archiveView}
							data-swapped={swapped.current || undefined}
						>
							<div className="sidebar-recents-head">
								<h2 className="sidebar-section-title" data-sidebar-key="heading:recents">
									<span
										key={archiveView}
										className="sidebar-recents-label"
										data-direction={archiveView === 'archived' ? 'forward' : 'back'}
									>
										{archiveHeading(archiveView)}
									</span>
								</h2>
								{archiveView === 'recents' && onFilterChange && (
									<Button
										variant="ghost-muted"
										size="xs"
										aria-label={`Recents filter: ${filterLabels[filter]}`}
										title={`Show ${filterLabels[nextSidebarFilter[filter]]}`}
										data-keep={filter !== 'all' || undefined}
										onClick={() => changeFilter(nextSidebarFilter[filter])}
									>
										{filterLabels[filter]}
									</Button>
								)}
								{archiveView === 'recents' && onViewChange && (
									<SidebarGroupSortMenu
										view={view}
										filtered={filter !== 'all'}
										onChange={onViewChange}
									/>
								)}
								{archive && (
									<Tooltip>
										<TooltipTrigger
											render={
												<Button
													variant="ghost-muted"
													size="icon-xs"
													className="sidebar-archive-toggle"
													aria-label={archiveToggleLabel(archiveView)}
													aria-pressed={archiveView === 'archived'}
													data-archive-toggle
													data-keep={archiveView === 'archived' || undefined}
													onClick={() => {
														clearSelection()
														archive.onViewChange(nextArchiveView(archiveView))
													}}
												/>
											}
										>
											<ArchiveIcon aria-hidden="true" />
										</TooltipTrigger>
										<TooltipPopup side="top">{archiveToggleLabel(archiveView)}</TooltipPopup>
									</Tooltip>
								)}
							</div>
							<div
								key={archiveView}
								className="sidebar-recents-body"
								data-archive-list
								tabIndex={-1}
							>
								{archiveView === 'archived' && archive ? (
									<ArchivedList
										load={archive.load}
										rows={archiveRows}
										projects={projectById}
										restoringId={archive.restoringId}
										emptyText={emptyText}
										onRestore={archive.onRestore}
										onDelete={archive.onDelete}
										onMore={archive.onMore}
										loadingMore={archive.loadingMore}
										onRetry={archive.onRetry}
										checkbox={checkbox}
										selectable={Boolean(onBatch)}
										quietMotion={quietMotion}
									/>
								) : (
									<>
										{recent.length > 0 && (
											<RecentList
												rows={recentRows}
												checkbox={checkbox}
												groupByDay={filter === 'all'}
												view={view}
												projects={projectById}
												threads={threads}
												backgroundWork={backgroundWork}
												unread={unread}
												sessionId={sessionId}
												active={
													conversationCollection === 'recents' ||
													(pinnedApart &&
														recent.some((item) => item.id === sessionId && item.pinned))
												}
												onConversation={(view) => onConversation(view, 'recents')}
												rowActions={rowActions}
												quietMotion={quietMotion}
											/>
										)}
										{(moreRecents || (filter === 'all' && recentShown > RECENTS_SHOWN)) && (
											<div className="sidebar-list-disclosure">
												{moreRecents && (
													<button
														type="button"
														aria-label="Show more recent conversations"
														disabled={loadingOlder}
														onClick={() => void showMoreRecents()}
													>
														{loadingOlder ? 'Loading…' : 'Show more'}
													</button>
												)}
												{recentShown > RECENTS_SHOWN && (
													<button
														type="button"
														aria-label="Show less recent conversations"
														onClick={() => setRecentShown(RECENTS_SHOWN)}
													>
														Show less
													</button>
												)}
											</div>
										)}
										{emptyText && <p className="sidebar-empty-note">{emptyText}</p>}
									</>
								)}
							</div>
						</section>
					)}
				</div>
				{selected.length > 0 && (
					<fieldset className="sidebar-selection-bar">
						<legend className="sr-only">Selected conversations</legend>
						<span>{selected.length} selected</span>
						{archiveView === 'archived' ? (
							<Button
								size="xs"
								disabled={batchBusy || !!archive?.restoringId}
								onClick={() => void runBatch('restore')}
							>
								Restore
							</Button>
						) : (
							<>
								{rowActions?.pin && (
									<Button
										size="xs"
										disabled={batchBusy}
										onClick={() =>
											void runBatch(selected.every((row) => row.pinned) ? 'unpin' : 'pin')
										}
									>
										{selected.every((row) => row.pinned) ? 'Unpin' : 'Pin'}
									</Button>
								)}
								{onMove && (
									<Button
										size="xs"
										aria-label="Move to project"
										disabled={batchBusy}
										onClick={() => void runMove()}
									>
										Move
									</Button>
								)}
								{rowActions?.archive && archive && (
									<Button size="xs" disabled={batchBusy} onClick={() => void runBatch('archive')}>
										Archive
									</Button>
								)}
							</>
						)}
						<Button
							size="icon-xs"
							variant="ghost-muted"
							aria-label="Clear selection"
							onClick={clearSelection}
						>
							<XIcon aria-hidden="true" />
						</Button>
					</fieldset>
				)}
				{foot}
			</aside>
		</>
	)
}

/**
 * A project whose folder is gone. It stays in the list, dimmed, instead of vanishing: the person
 * can point Namzu at the folder's new place or take the project out.
 */
function MissingProjectRow({
	project,
	onLocate,
	onRemove,
}: {
	project: ProjectView
	onLocate?: (project: ProjectView) => void
	onRemove?: (project: ProjectView, trigger: HTMLElement | null) => void
}) {
	return (
		<div
			className="sidebar-project-group sidebar-project-missing"
			data-project-group={project.id}
			data-sidebar-key={`project:${project.id}`}
			data-project-missing
		>
			<div className="sidebar-project-missing-name" title={project.path}>
				<FolderIcon aria-hidden="true" />
				<span className="sidebar-project-name" dir="auto">
					{project.name}
				</span>
			</div>
			<p className="sidebar-project-missing-note">Folder not found</p>
			<div className="sidebar-project-missing-actions">
				{onLocate && (
					<Button
						variant="outline"
						size="xs"
						aria-label={`Locate the folder for “${project.name}”`}
						onClick={() => onLocate(project)}
					>
						Locate folder
					</Button>
				)}
				{onRemove && (
					<Button
						className="sidebar-project-missing-remove"
						variant="ghost-muted"
						size="xs"
						aria-label={`Remove “${project.name}”`}
						onClick={(event) => onRemove(project, event.currentTarget)}
					>
						Remove
					</Button>
				)}
			</div>
		</div>
	)
}

/** The row: toggle and name from the caller, plus the "…" menu and the same menu on right-click. */
const projectAttentionId = (projectId: string) => `project-attention-${projectId}`

/**
 * The one mark at the end of a project's row, for what has no row on screen: conversations that are
 * folded away or behind "Show more", and the project's threads. A mark without a word; the sentence
 * is its tooltip and the row's description.
 */
function ProjectMark({
	projectId,
	attention,
}: { projectId: string; attention: ProjectAttention | undefined }) {
	const running = useRunningThreads(projectId)
	const waiting = useNeedsYouThreads(projectId)
	if (!attention && running === 0 && waiting === 0) return null
	const kind: ProjectAttentionKind =
		attention?.kind === 'waiting' || waiting > 0
			? 'waiting'
			: running > 0
				? 'running'
				: (attention?.kind ?? 'running')
	const label = [
		attention?.label,
		running === 0
			? undefined
			: running === 1
				? 'A thread is running'
				: `${running} threads are running`,
		waiting === 0
			? undefined
			: waiting === 1
				? 'A thread needs you'
				: `${waiting} threads need you`,
	]
		.filter(Boolean)
		.join('. ')
	return (
		<span
			className="sidebar-project-mark"
			data-kind={kind}
			data-project-running={running > 0 || undefined}
			data-project-needs-you={waiting > 0 || undefined}
			title={label}
		>
			{kind === 'waiting' ? (
				<ShieldQuestionIcon aria-hidden="true" />
			) : kind === 'running' ? (
				<LoaderCircleIcon className="thread-running-indicator" aria-hidden="true" />
			) : kind === 'error' ? (
				<span className="connection-dot error" aria-hidden="true" />
			) : (
				<span className="thread-unread-dot" aria-hidden="true" />
			)}
			<span id={projectAttentionId(projectId)} className="sr-only">
				{label}
			</span>
		</span>
	)
}

function ProjectHeading({
	project,
	selected,
	pinned,
	attention,
	chats,
	onRemoveProject,
	onEditProject,
	onPinProject,
	onArchiveChats,
	onRestartProject,
	onOpenProjectFolder,
	onOpenArchived,
	children,
}: {
	project: ProjectView
	selected: boolean
	pinned: boolean
	/** What the project's conversations need from the person, raised from their own marks. */
	attention?: ProjectAttention
	/** How many chats are listed, how many of them can be archived and are working, and whether older exist. */
	chats: { count: number; total: number; running: number; more?: boolean }
	onRemoveProject?: (project: ProjectView, trigger: HTMLElement | null) => void
	onEditProject?: (project: ProjectView, trigger: HTMLElement | null) => void
	onPinProject?: (project: ProjectView, pinned: boolean) => void
	onArchiveChats?: (
		project: ProjectView,
		trigger: HTMLElement | null,
		chats: { total: number; running: number },
	) => void
	onRestartProject?: (id: string) => void
	onOpenProjectFolder?: (project: ProjectView) => void
	onOpenArchived?: () => void
	/** Called with whether the menu is open and the hover card's words for this project. */
	children: (state: { menuOpen: boolean; card: ProjectCardModel }) => ReactNode
}) {
	const row = useRef<HTMLDivElement>(null)
	const [menuOpen, setMenuOpen] = useState(false)
	const removable = onRemoveProject !== undefined && !project.palId && !project.isChat
	const props = {
		className: 'sidebar-project-heading',
		'data-selected': selected || undefined,
		'data-removable': removable || undefined,
		'data-menu-open': menuOpen || undefined,
	}
	const trigger = () => row.current?.querySelector<HTMLElement>('.project-row') ?? null
	const card = projectCardModel({
		project,
		chatCount: chats.count,
		moreChats: chats.more,
		pinned,
		attention,
	})
	const actions =
		onRemoveProject && removable
			? {
					onRemove: () => onRemoveProject(project, trigger()),
					pinned,
					...(onPinProject ? { onPin: () => onPinProject(project, !pinned) } : {}),
					...(onEditProject ? { onEdit: () => onEditProject(project, trigger()) } : {}),
					...(onArchiveChats
						? {
								onArchiveChats: () => onArchiveChats(project, trigger(), chats),
								archiveChatsDisabled: chats.total === 0,
							}
						: {}),
					...(!project.missing ? { onSettings: () => openProjectSettings(project.id) } : {}),
					...(onRestartProject && project.status === 'ready'
						? { onRestart: () => onRestartProject(project.id) }
						: {}),
					...(onOpenProjectFolder && project.path
						? {
								onOpenFolder: () => onOpenProjectFolder(project),
								openFolderLabel: openFolderLabel(
									typeof navigator === 'undefined' ? '' : navigator.platform,
								),
							}
						: {}),
					...(onOpenArchived ? { onArchived: onOpenArchived } : {}),
				}
			: undefined
	const body = (
		<>
			{children({ menuOpen, card })}
			{actions && (
				<ProjectMoreMenu
					label={`${project.name} actions`}
					triggerLabel={`Actions for ${project.name}`}
					restoreFocus={trigger}
					onOpenChange={setMenuOpen}
					actions={actions}
				/>
			)}
		</>
	)
	if (!actions)
		return (
			<div ref={row} {...props}>
				{body}
			</div>
		)
	return (
		<ProjectContextMenu
			label={`${project.name} actions`}
			render={<div ref={row} {...props} />}
			restoreFocus={trigger}
			onOpenChange={setMenuOpen}
			actions={actions}
		>
			{body}
		</ProjectContextMenu>
	)
}

/** The open terminals of a project, above its conversations. */
function TerminalList({
	tabs,
	project,
	activeId,
	onOpen,
	onClose,
}: {
	tabs: readonly TerminalTabView[]
	project: ProjectView
	activeId?: string
	onOpen?: (tab: TerminalTabView) => void
	onClose?: (tab: TerminalTabView) => void
}) {
	if (tabs.length === 0) return null
	return (
		<ul
			aria-label={`${project.name} terminals`}
			className="sidebar-project-list sidebar-terminal-list relative flex flex-col"
		>
			{tabs.map((tab) => (
				<li
					key={tab.id}
					className="sidebar-thread-item sidebar-terminal-item relative list-none"
					data-terminal-row={tab.id}
					data-removable={onClose ? true : undefined}
					data-ended={tab.status !== 'running' || undefined}
				>
					<button
						type="button"
						title={terminalStatusText(tab)}
						aria-label={`${tab.title}, terminal${tab.status === 'running' ? '' : ', ended'}`}
						aria-current={activeId === tab.id ? 'page' : undefined}
						onClick={() => onOpen?.(tab)}
						className={`group/sidebar-row sidebar-conversation-button relative w-full cursor-pointer overflow-hidden rounded-md text-left outline-hidden select-none focus-visible:bg-(--focus-tint)! text-sidebar-foreground ${
							activeId === tab.id
								? 'bg-sidebar-row-active'
								: 'bg-transparent hover:bg-sidebar-row-hover'
						}`}
					>
						<div className="conversation-row">
							<span className="sidebar-terminal-mark conversation-row-mark" aria-hidden="true">
								<TerminalMark tab={tab} />
							</span>
							<span className="conversation-row-title" dir="auto">
								{tab.title}
							</span>
							<span className="conversation-row-state">
								<TerminalBadge tab={tab} />
							</span>
						</div>
					</button>
					{onClose && (
						<div className="sidebar-thread-actions">
							<Button
								variant="ghost-muted"
								size="icon-xs"
								className="sidebar-thread-action"
								aria-label={`Close terminal ${tab.title}`}
								onClick={() => onClose(tab)}
							>
								<XIcon aria-hidden="true" />
							</Button>
						</div>
					)}
				</li>
			))}
		</ul>
	)
}

type RowCheckbox = (view: ConversationView) => ReactNode

const inRecents = (row: Element | null) => Boolean(row?.closest('.sidebar-recents'))

/**
 * What a Shift-click takes: every conversation drawn from the anchor's row to the clicked row, each
 * once, the anchor first and the clicked one last. A range can run from a project into Recents.
 */
function rangeIds(
	sidebar: Element,
	anchor: { id: string; inRecents: boolean },
	clicked: Element | null,
): string[] {
	const rows = [
		...sidebar.querySelectorAll<HTMLElement>('[data-thread-item][data-session-id]'),
	].filter((item) => item.getClientRects().length > 0 && !item.closest('[hidden]'))
	const copies = rows.filter((item) => item.dataset.sessionId === anchor.id)
	const from = copies.find((item) => inRecents(item) === anchor.inRecents) ?? copies[0]
	const start = from ? rows.indexOf(from) : -1
	const end = rows.findIndex((item) => item.contains(clicked))
	if (start < 0 || end < 0) return []
	const first = rows[start]?.dataset.sessionId ?? ''
	const last = rows[end]?.dataset.sessionId ?? ''
	const between = rows
		.slice(Math.min(start, end), Math.max(start, end) + 1)
		.map((item) => item.dataset.sessionId ?? '')
		.filter((id) => id !== first && id !== last)
	return [first, ...new Set(between), last]
}

function ThreadList({
	rows,
	project,
	threads,
	backgroundWork,
	unread,
	sessionId,
	active,
	expanded,
	onExpandedChange,
	onConversation,
	rowActions,
	checkbox,
	quietMotion,
	older,
	loadingOlder,
	onShowOlder,
}: {
	/** The project has conversations older than these rows. */
	older?: boolean
	loadingOlder?: boolean
	onShowOlder?: () => void
	rows: ConversationView[]
	project: ProjectView
	threads: Record<string, ThreadState>
	backgroundWork?: Readonly<Record<string, BackgroundWorkStatus>>
	unread?: ReadonlySet<string>
	sessionId: string
	active: boolean
	expanded: boolean
	onExpandedChange: (expanded: boolean) => void
	onConversation: (view: ConversationView) => void
	rowActions?: ThreadRowActions
	checkbox: RowCheckbox
	quietMotion?: () => boolean
}) {
	const limitedRows = visibleProjectRows(rows, {
		sessionId,
		threads,
		backgroundWork,
	})
	const shownRows = expanded ? rows : limitedRows
	const hasExtra = limitedRows.length < rows.length
	const list = useThreadListMotion(quietMotion)
	return (
		<ul
			ref={list}
			aria-label={`${project.name} conversations`}
			className="sidebar-project-list relative flex flex-col"
		>
			{shownRows.map((item) => (
				<ThreadCard
					key={item.id}
					conversation={item}
					project={project}
					thread={threads[item.id]}
					backgroundWork={backgroundWork?.[item.id]}
					unread={unread?.has(item.id)}
					active={active && item.id === sessionId}
					onClick={() => onConversation(item)}
					rowActions={rowActions}
					checkbox={checkbox(item)}
				/>
			))}
			{(hasExtra || older) && (
				<li className="sidebar-list-disclosure">
					{hasExtra && !expanded ? (
						<button
							type="button"
							aria-label={`Show more ${project.name} conversations`}
							aria-expanded={false}
							onClick={() => onExpandedChange(true)}
						>
							Show more
						</button>
					) : older ? (
						// Everything listed is showing: the next rows are older ones still to be listed.
						<button
							type="button"
							aria-label={`Show older ${project.name} conversations`}
							disabled={loadingOlder}
							onClick={() => {
								onExpandedChange(true)
								onShowOlder?.()
							}}
						>
							{loadingOlder ? 'Loading…' : 'Show more'}
						</button>
					) : null}
					{hasExtra && expanded && (
						<button
							type="button"
							aria-label={`Show less ${project.name} conversations`}
							aria-expanded={true}
							onClick={() => onExpandedChange(false)}
						>
							Show less
						</button>
					)}
				</li>
			)}
		</ul>
	)
}

/** The default order is whatever the host delivered; any other choice is applied here. */
function sortedForView(
	rows: ConversationView[],
	view: SidebarView,
	order: (left: ConversationView, right: ConversationView) => number,
) {
	return view.sortBy === 'updated' && !view.ascending ? rows : rows.sort(order)
}

function RecentList({
	groupByDay,
	rows,
	projects,
	threads,
	backgroundWork,
	unread,
	sessionId,
	active,
	onConversation,
	rowActions,
	checkbox,
	quietMotion,
	view,
}: {
	view: SidebarView
	rows: ConversationView[]
	projects: ReadonlyMap<string, ProjectView>
	threads: Record<string, ThreadState>
	backgroundWork?: Readonly<Record<string, BackgroundWorkStatus>>
	unread?: ReadonlySet<string>
	sessionId: string
	active: boolean
	onConversation: (view: ConversationView) => void
	rowActions?: ThreadRowActions
	checkbox: RowCheckbox
	groupByDay: boolean
	quietMotion?: () => boolean
}) {
	const list = useThreadListMotion(quietMotion)
	useLocalDay()
	const sections =
		groupByDay && view.groupBy !== 'none'
			? recentSections(rows, Date.now(), view, projects)
			: [{ key: 'filtered', label: '', rows }]
	const headed = groupByDay && view.groupBy !== 'none'
	return (
		<ul
			ref={list}
			className="sidebar-recent-list relative flex flex-col"
			aria-label="Recent conversations"
		>
			{sections.map((section) => (
				<Fragment key={section.key}>
					{headed && (
						<li
							className="sidebar-day-heading list-none"
							data-sidebar-key={`day:${section.key}`}
							data-day-group={section.key}
						>
							<h3>{section.label}</h3>
						</li>
					)}
					{section.rows.map((item) => {
						const project = projects.get(item.projectId)
						return project ? (
							<ThreadCard
								key={item.id}
								conversation={item}
								project={project}
								thread={threads[item.id]}
								backgroundWork={backgroundWork?.[item.id]}
								unread={unread?.has(item.id)}
								active={active && item.id === sessionId}
								onClick={() => onConversation(item)}
								rowActions={rowActions}
								checkbox={checkbox(item)}
								projectLabel={project.isChat ? 'No project' : project.name}
							/>
						) : null
					})}
				</Fragment>
			))}
		</ul>
	)
}

/** The archived conversations of every project: placeholders while they load, a sentence when they cannot. */
function ArchivedList({
	load,
	rows,
	projects,
	restoringId,
	emptyText,
	onRestore,
	checkbox,
	selectable,
	onRetry,
	onDelete,
	onMore,
	loadingMore,
	quietMotion,
}: {
	load: ArchiveLoad
	rows: ConversationView[]
	projects: ReadonlyMap<string, ProjectView>
	restoringId: string
	emptyText: string
	onRestore: (view: ConversationView) => void
	checkbox: RowCheckbox
	selectable: boolean
	onRetry: () => void
	onDelete?: SidebarArchive['onDelete']
	onMore?: () => void
	loadingMore?: boolean
	quietMotion?: () => boolean
}) {
	if (load.status === 'idle' || load.status === 'loading')
		return (
			<output className="sidebar-archive-loading" aria-busy="true">
				<span className="sr-only">Loading archived conversations</span>
				<span className="sidebar-archive-placeholder" />
				<span className="sidebar-archive-placeholder" />
				<span className="sidebar-archive-placeholder" />
			</output>
		)
	if (load.status === 'error')
		return (
			<div className="sidebar-archive-failure" role="alert">
				<p className="sidebar-empty-note">{load.message}</p>
				<Tooltip>
					<TooltipTrigger
						render={
							<Button
								variant="ghost-muted"
								size="icon-xs"
								aria-label="Try again"
								onClick={onRetry}
							/>
						}
					>
						<RefreshIcon aria-hidden="true" />
					</TooltipTrigger>
					<TooltipPopup side="top">Try again</TooltipPopup>
				</Tooltip>
			</div>
		)
	return (
		<>
			<ArchivedRows
				rows={rows}
				projects={projects}
				restoringId={restoringId}
				onRestore={onRestore}
				onDelete={onDelete}
				checkbox={checkbox}
				selectable={selectable}
				quietMotion={quietMotion}
			/>
			{onMore && (
				<Button variant="ghost-muted" disabled={loadingMore} onClick={onMore}>
					{loadingMore ? 'Loading…' : 'Show more'}
				</Button>
			)}
			{emptyText && <p className="sidebar-empty-note">{emptyText}</p>}
			{load.unreadable > 0 && rows.length > 0 && (
				<p className="sidebar-empty-note">
					{load.unreadable === 1
						? 'One project could not be read, so its archive is missing here.'
						: `${load.unreadable} projects could not be read, so their archives are missing here.`}
				</p>
			)}
		</>
	)
}

function ArchivedRows({
	rows,
	projects,
	restoringId,
	onRestore,
	onDelete,
	checkbox,
	selectable,
	quietMotion,
}: {
	rows: ConversationView[]
	projects: ReadonlyMap<string, ProjectView>
	restoringId: string
	onRestore: (view: ConversationView) => void
	onDelete?: SidebarArchive['onDelete']
	checkbox: RowCheckbox
	selectable: boolean
	quietMotion?: () => boolean
}) {
	const list = useThreadListMotion(quietMotion)
	return (
		<ul
			ref={list}
			className="sidebar-recent-list relative flex flex-col"
			aria-label="Archived conversations"
		>
			{rows.map((item) => {
				const project = projects.get(item.projectId)
				return project ? (
					<ArchivedThreadRow
						key={item.id}
						conversation={item}
						project={project}
						busy={restoringId !== ''}
						onRestore={onRestore}
						onDelete={item.canDeleteArchived ? onDelete : undefined}
						checkbox={checkbox(item)}
						selectable={selectable}
					/>
				) : null
			})}
		</ul>
	)
}

function useThreadListMotion(quiet?: () => boolean) {
	const list = useRef<HTMLUListElement>(null)
	const motion = useRef<ReturnType<typeof createSidebarListMotion> | null>(null)
	useLayoutEffect(() => {
		if (!list.current) return
		const instance = createSidebarListMotion(list.current)
		motion.current = instance
		instance.update(false)
		return () => {
			instance.dispose()
			motion.current = null
		}
	}, [])
	useLayoutEffect(() => {
		motion.current?.update(!quiet?.())
	})
	return list
}
