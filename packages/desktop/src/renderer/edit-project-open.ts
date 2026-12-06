/**
 * Where the project row, its menu and its hover card ask for the Edit project dialog. The app
 * registers its listener here once it is mounted; until one is, `openEditProject` answers false and
 * the caller falls back to the rename dialog, so "Edit" always leads somewhere.
 */
type Listener = (projectId: string) => void
const listeners = new Set<Listener>()

/** Opens the Edit project dialog; false when nobody is listening. */
export function openEditProject(projectId: string): boolean {
	if (listeners.size === 0) return false
	for (const listener of listeners) listener(projectId)
	return true
}

/** Registers the app's listener; the returned function takes it away. */
export function onOpenEditProject(listener: Listener): () => void {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}

/** Same registration under the name the project menu used. */
export const registerEditProjectOpener = onOpenEditProject
