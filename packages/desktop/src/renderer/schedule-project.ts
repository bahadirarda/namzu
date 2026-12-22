import type { ScheduledRunOpening } from '../shared/protocol.js'
import { normalizeFolder } from '../shared/schedule-folder.js'
import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'

export { normalizeFolder }

/** A project as far as matching a task's folder goes. */
export interface ScheduleProjectRef {
	id: string
	path: string
	name: string
	/** The folders the project was given besides its own, the ones it may use now. */
	folders?: readonly string[]
}

/** The Scheduled page's project choice: every task, the ones with no project, or one project's. */
export type ProjectScope = 'all' | 'none' | { projectId: string }

export const NO_PROJECT_LABEL = 'No project'
export const ALL_PROJECTS_LABEL = 'All projects'

/**
 * The projects a task's folder belongs to: the one whose own folder it is; when it is nobody's
 * own, every project that was given it. A task with no folder has none.
 */
function projectIdsForFolder(
	folder: string | undefined,
	projects: readonly ScheduleProjectRef[],
): string[] {
	if (!folder) return []
	const wanted = normalizeFolder(folder)
	const own = projects.filter((project) => normalizeFolder(project.path) === wanted)
	const found = own.length
		? own
		: projects.filter((project) =>
				project.folders?.some((given) => normalizeFolder(given) === wanted),
			)
	return found.map((project) => project.id)
}

/** The first project this folder belongs to, its own before one that was given it. */
export function projectIdForFolder(
	folder: string | undefined,
	projects: readonly ScheduleProjectRef[],
): string | undefined {
	return projectIdsForFolder(folder, projects)[0]
}

/** The project a task belongs to. A task that works in no folder belongs to none. */
export function jobProjectId(
	job: Pick<ScheduleJobSummaryAnswer, 'folder' | 'workspace'>,
	projects: readonly ScheduleProjectRef[],
): string | undefined {
	return job.workspace === 'none' ? undefined : projectIdForFolder(job.folder, projects)
}

/** The tasks the chosen scope shows, in the order they came in. */
export function jobsInScope<T extends Pick<ScheduleJobSummaryAnswer, 'folder' | 'workspace'>>(
	jobs: readonly T[],
	projects: readonly ScheduleProjectRef[],
	scope: ProjectScope,
): T[] {
	if (scope === 'all') return [...jobs]
	return jobs.filter((job) => {
		const ids = job.workspace === 'none' ? [] : projectIdsForFolder(job.folder, projects)
		return scope === 'none' ? ids.length === 0 : ids.includes(scope.projectId)
	})
}

/** A scope whose project is no longer open falls back to every project. */
export function validScope(
	scope: ProjectScope,
	projects: readonly ScheduleProjectRef[],
): ProjectScope {
	return typeof scope === 'object' && !projects.some((project) => project.id === scope.projectId)
		? 'all'
		: scope
}

export function scopeLabel(scope: ProjectScope, projects: readonly ScheduleProjectRef[]): string {
	if (scope === 'all') return ALL_PROJECTS_LABEL
	if (scope === 'none') return NO_PROJECT_LABEL
	return projects.find((project) => project.id === scope.projectId)?.name ?? ALL_PROJECTS_LABEL
}

/** What to tell the person when a run's conversation did not open; `undefined` when it did. */
/** Said when opening a run had to bring its conversation back out of the archive. */
export const RUN_RESTORED = 'It had been put in the archive, so it is back in your list.'

export function runOpeningNotice(opening: ScheduledRunOpening | undefined): string | undefined {
	if (opening?.kind === 'opened') return undefined
	if (opening?.kind === 'not-a-project' && opening.folderOf)
		return `This run’s conversation is kept with the task’s folder, one of the folders of “${opening.folderOf}”. To read it, add that folder as a project of its own.`
	if (opening?.kind === 'not-a-project')
		return `This run’s conversation is kept with the task’s folder, which is not a project in this window. Add that folder as a project to open it: ${opening.folder}`
	if (opening?.kind === 'folder-gone')
		return 'The folder this task works in is not on this computer any more, so the run’s conversation can’t be opened. What the run answered is still shown with the task.'
	return 'This run’s conversation is not kept any more. What the run answered is still shown with the task.'
}
