import { Menu } from '@base-ui/react/menu'
import { useMemo, useState } from 'react'
import type { ProjectIcon } from '../shared/project-settings-protocol.js'
import type { ConversationView, ProjectView } from '../shared/protocol.js'
import './customize-page.css'
import { PinIcon, PlusIcon, SearchIcon, SortIcon, XIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { ProjectIconGlyph } from './project-icon-picker.js'
import {
	PROJECT_KIND_SORTS,
	type ProjectKindSort,
	filterProjects,
	sortProjects,
} from './project-kind-model.js'
import { ProjectMoreMenu, type ProjectRowActions } from './project-row-actions.js'
import './projects-page.css'
import { relativeTimeLabel } from './time-format.js'
import { floatingPadding } from './ui/floating.js'

/** The words under a project's name: when anything last happened in it. */
export function projectActivityLabel(updatedAt: number | undefined, now: number): string {
	return updatedAt === undefined ? 'No conversations yet' : relativeTimeLabel(updatedAt, now)
}

/** What stands in the way of a project, said in place of its last activity; absent when nothing does. */
export function projectCardNote(
	project: Pick<ProjectView, 'status' | 'trusted' | 'missing'>,
): string | undefined {
	if (project.missing) return 'Folder not found'
	if (project.status === 'connecting') return 'Connecting…'
	if (project.status === 'error') return 'Not connected'
	return project.trusted ? undefined : 'Folder access required'
}

/** The latest conversation time of each project, in milliseconds. */
export function lastActivityByProject(
	conversations: readonly Pick<ConversationView, 'projectId' | 'updatedAt'>[],
): Map<string, number> {
	const out = new Map<string, number>()
	for (const item of conversations) {
		const at = Date.parse(item.updatedAt)
		if (Number.isNaN(at)) continue
		if (at > (out.get(item.projectId) ?? 0)) out.set(item.projectId, at)
	}
	return out
}

export interface ProjectsPageProps {
	/** Every project, with or without a folder of the person's. */
	projects: readonly ProjectView[]
	conversations: readonly Pick<ConversationView, 'projectId' | 'updatedAt'>[]
	icons: ReadonlyMap<string, ProjectIcon>
	pinned: ReadonlySet<string>
	now: number
	onOpen: (id: string) => void
	onCreate: () => void
	onPin?: (project: ProjectView, pinned: boolean) => void
	/** Points a project whose folder is gone at its new place. */
	onLocate?: (project: ProjectView) => void
	/** What the card's "..." menu offers; a missing action is left out of the menu. */
	menuActions: (project: ProjectView) => ProjectRowActions | undefined
}

/**
 * The page that lists every project as a card: its icon, its name, when it was last used and a
 * pin. Search and sort sit above the cards; "New project" opens the form.
 */
export function ProjectsPage({
	projects,
	conversations,
	icons,
	pinned,
	now,
	onOpen,
	onCreate,
	onPin,
	onLocate,
	menuActions,
}: ProjectsPageProps) {
	const [query, setQuery] = useState('')
	const [searching, setSearching] = useState(false)
	const [sort, setSort] = useState<ProjectKindSort>('updated')
	const activity = useMemo(() => lastActivityByProject(conversations), [conversations])
	const shown = useMemo(
		() => sortProjects(filterProjects(projects, query), sort, pinned, activity),
		[projects, query, sort, pinned, activity],
	)
	const closeSearch = () => {
		setQuery('')
		setSearching(false)
	}
	return (
		<section className="projects-page" aria-labelledby="projects-page-heading">
			<div className="projects-content">
				<h1 id="projects-page-heading" className="projects-title">
					Projects
				</h1>
				<div className="projects-controls" data-audit-row>
					<p className="projects-count" data-projects-count>
						{projects.length === 1 ? '1 project' : `${projects.length} projects`}
					</p>
					<div className="projects-tools" data-audit-row>
						{searching ? (
							<div className="customize-search projects-search">
								<SearchIcon aria-hidden="true" />
								<input
									type="search"
									aria-label="Search projects"
									placeholder="Search"
									value={query}
									// biome-ignore lint/a11y/noAutofocus: the person just pressed the search button
									autoFocus
									onChange={(event) => setQuery(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === 'Escape') closeSearch()
									}}
								/>
								<button
									type="button"
									className="customize-search-clear"
									aria-label="Close search"
									onClick={closeSearch}
								>
									<XIcon />
								</button>
							</div>
						) : (
							<button
								type="button"
								className="projects-icon-button"
								aria-label="Search projects"
								onClick={() => setSearching(true)}
							>
								<SearchIcon />
							</button>
						)}
						<Menu.Root>
							<Menu.Trigger className="projects-icon-button" aria-label="Sort projects">
								<SortIcon />
							</Menu.Trigger>
							<Menu.Portal>
								<Menu.Positioner
									className="conversation-actions-positioner"
									align="end"
									sideOffset={MENU_OFFSET}
									collisionPadding={floatingPadding(8)}
								>
									<Menu.Popup className="conversation-actions-popup" aria-label="Sort projects">
										{PROJECT_KIND_SORTS.map((item) => (
											<Menu.CheckboxItem
												key={item.id}
												className="conversation-actions-item"
												checked={sort === item.id}
												closeOnClick
												onCheckedChange={() => setSort(item.id)}
											>
												<span className="conversation-actions-label">{item.label}</span>
											</Menu.CheckboxItem>
										))}
									</Menu.Popup>
								</Menu.Positioner>
							</Menu.Portal>
						</Menu.Root>
						<button
							type="button"
							className="customize-add projects-new"
							data-projects-new
							onClick={onCreate}
						>
							<PlusIcon aria-hidden="true" />
							New project
						</button>
					</div>
				</div>
				{projects.length === 0 ? (
					<div className="projects-empty" data-projects-empty>
						<p className="projects-empty-title">No projects yet</p>
						<p className="projects-empty-text">
							A project keeps conversations, files and instructions for one piece of work in one
							place.
						</p>
					</div>
				) : shown.length === 0 ? (
					<p className="projects-empty-text" data-projects-no-match>
						No project matches “{query.trim()}”.
					</p>
				) : (
					<ul className="projects-grid" aria-label="Projects">
						{shown.map((project) => {
							const isPinned = pinned.has(project.path)
							const actions = menuActions(project)
							const note = projectCardNote(project)
							const gone = project.missing === true
							return (
								<li
									key={project.id}
									className="projects-card"
									data-project-card={project.id}
									data-pinned={isPinned || undefined}
								>
									<button
										type="button"
										className="projects-card-main"
										aria-label={
											gone ? `Locate the folder for “${project.name}”` : `Open ${project.name}`
										}
										aria-describedby={note ? `project-card-note-${project.id}` : undefined}
										disabled={gone && !onLocate}
										onClick={() => (gone ? onLocate?.(project) : onOpen(project.id))}
									>
										<span className="projects-card-tile" aria-hidden="true">
											<ProjectIconGlyph
												icon={icons.get(project.id)}
												kind={project.kind ?? 'folder'}
												size={18}
											/>
										</span>
										<span className="projects-card-text">
											<span className="projects-card-name">{project.name}</span>
											<span className="projects-card-when" id={`project-card-note-${project.id}`}>
												{note ?? projectActivityLabel(activity.get(project.id), now)}
												{gone && onLocate ? '. Select to locate it.' : ''}
											</span>
										</span>
									</button>
									<span className="projects-card-actions">
										{actions && (
											<ProjectMoreMenu
												label={`${project.name} actions`}
												triggerLabel={`Actions for ${project.name}`}
												restoreFocus={() => null}
												actions={actions}
											/>
										)}
										{onPin && (
											<button
												type="button"
												className="projects-pin"
												aria-pressed={isPinned}
												aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${project.name}`}
												onClick={() => onPin(project, !isPinned)}
											>
												<PinIcon aria-hidden="true" />
											</button>
										)}
									</span>
								</li>
							)
						})}
					</ul>
				)}
			</div>
		</section>
	)
}
