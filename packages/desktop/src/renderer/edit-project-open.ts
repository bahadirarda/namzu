/**
 * Opens the Edit project dialog from anywhere (the sidebar row, its menu, a hover card) without
 * importing the dialog. The app listens once; a call with nobody listening does nothing.
 */
type Listener = (projectId: string) => void
const listeners = new Set<Listener>()

export function openEditProject(projectId: string): void {
	for (const listener of listeners) listener(projectId)
}

/** Registers the app's listener; the returned function takes it away. */
export function onOpenEditProject(listener: Listener): () => void {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}
