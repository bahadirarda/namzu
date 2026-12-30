import type { ProjectView } from '../shared/protocol.js'

/**
 * A global New conversation never inherits a Pal's managed workspace. A chat's own temporary
 * folder is never handed on either: each chat gets a folder of its own, so the answer is
 * "none" and the caller asks for a fresh chat. The project in front is the place also while its
 * engine is still starting; the caller waits for it. Only one that cannot be used is passed over.
 */
export function normalConversationProject(
	projects: readonly ProjectView[],
	currentId: string,
	previousId?: string,
): ProjectView | undefined {
	const current = projects.find((project) => project.id === currentId && !project.palId)
	if (current?.status === 'connecting') return current.scratch ? undefined : current
	const available = projects.filter(
		(project) => !project.palId && project.trusted && project.status === 'ready',
	)
	const remembered =
		available.find((project) => project.id === currentId) ??
		available.find((project) => project.id === previousId)
	if (remembered) return remembered.scratch ? undefined : remembered
	return available.find((project) => !project.scratch)
}
