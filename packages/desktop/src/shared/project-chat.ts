/**
 * A project made in the app has one chat that is the project itself: it opens when the project
 * does, its tab carries the project's name, and the Threads and Context panel stays beside it.
 * Underneath it is the project's Overview conversation (the engine's thread tools key on that),
 * so the stored `overview` mark stays; only what the person reads changes.
 */

/** What the Overview conversation of a plain folder is called. */
export const OVERVIEW_CONVERSATION_TITLE = 'Overview'

type ProjectIdentity = { kind?: 'folder' | 'project'; name: string }

/** The title a new project chat starts with: the project's name for a project, "Overview" for a folder. */
export function projectChatTitle(project: ProjectIdentity): string {
	return project.kind === 'project' ? project.name : OVERVIEW_CONVERSATION_TITLE
}

/**
 * Whether an existing chat of a project still carries the old fixed title and should take the
 * project's name once. A title the person (or the engine) changed since is left alone.
 */
export function projectChatNeedsName(
	project: ProjectIdentity,
	conversation: { title: string; overview?: boolean },
): boolean {
	return (
		project.kind === 'project' &&
		conversation.overview === true &&
		conversation.title === OVERVIEW_CONVERSATION_TITLE &&
		project.name !== OVERVIEW_CONVERSATION_TITLE
	)
}
