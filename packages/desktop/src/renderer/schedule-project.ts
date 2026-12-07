import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'

/** A project as far as matching a task's folder goes. */
export interface ScheduleProjectRef {
	id: string
	path: string
	name: string
}

/** The Scheduled page's project choice: every task, the ones with no project, or one project's. */
export type ProjectScope = 'all' | 'none' | { projectId: string }

export const NO_PROJECT_LABEL = 'No project'
export const ALL_PROJECTS_LABEL = 'All projects'

/**
 * A folder written so two spellings of one place compare equal: forward slashes, no trailing
 * slash, and on a Windows path (a drive letter or a share) no difference in case.
 */
export function normalizeFolder(path: string): string {
	let text = path.trim().replace(/\\/g, '/')
	while (text.length > 1 && text.endsWith('/') && !/^[a-z]:\/$/i.test(text))
		text = text.slice(0, -1)
	return /^([a-z]:\/|\/\/)/i.test(text) ? text.toLowerCase() : text
}

/** The project whose folder is this task's folder; a task with no folder has none. */
export function projectIdForFolder(
	folder: string | undefined,
	projects: readonly ScheduleProjectRef[],
): string | undefined {
	if (!folder) return undefined
	const wanted = normalizeFolder(folder)
	return projects.find((project) => normalizeFolder(project.path) === wanted)?.id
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
		const id = jobProjectId(job, projects)
		return scope === 'none' ? id === undefined : id === scope.projectId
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
