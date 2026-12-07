import type { ConversationView, ProjectView } from '../shared/protocol.js'
import { foldedIncludes } from './text-fold.js'

/** One row of the project list in the move picker. */
export interface MoveChoice {
	project: ProjectView
	/** Why it cannot be picked; the row shows it and stays out of reach. */
	reason?: string
}

/** The project the rows come from when it is the same for every one of them; else undefined. */
export function sharedProjectId(rows: readonly ConversationView[]): string | undefined {
	const first = rows[0]?.projectId
	return first !== undefined && rows.every((row) => row.projectId === first) ? first : undefined
}

/**
 * The projects to list: the person's own, filtered by what they typed. A project the rows already
 * sit in is left out when they all sit in it; a folder that is gone, not trusted or not connected is
 * listed with the reason it cannot be chosen.
 */
export function moveChoices(
	projects: readonly ProjectView[],
	rows: readonly ConversationView[],
	query: string,
): MoveChoice[] {
	const search = query.trim()
	const here = sharedProjectId(rows)
	return projects
		.filter((project) => project.palId === undefined && !project.isChat && project.id !== here)
		.filter((project) => !search || foldedIncludes(`${project.name} ${project.path}`, search))
		.map((project) => {
			if (project.missing) return { project, reason: 'Folder not found' }
			if (!project.trusted) return { project, reason: 'Folder access required' }
			if (project.status === 'connecting') return { project, reason: 'Connecting…' }
			if (project.status !== 'ready') return { project, reason: 'Connection error' }
			return { project }
		})
}

/**
 * Whether "Don’t work in a project" is offered: every conversation that has a project of its own
 * can go there, so it is offered unless all the rows already sit in a chat workspace. The chat
 * folder itself is made (or found) when the person picks it.
 */
export function noProjectOffered(
	projects: readonly ProjectView[],
	rows: readonly ConversationView[],
): boolean {
	return rows.some((row) => !projects.find((project) => project.id === row.projectId)?.isChat)
}

/** The name a notice uses for a project; the chat workspace reads as "No project". */
export function placeName(project: ProjectView | undefined): string {
	if (!project) return 'the project'
	return project.isChat ? 'No project' : project.name
}

/** The project a single row sits in, by name, for the picker's top line. */
export function currentPlace(
	projects: readonly ProjectView[],
	rows: readonly ConversationView[],
): string | null {
	const id = sharedProjectId(rows)
	const project = projects.find((item) => item.id === id)
	return project ? placeName(project) : null
}
