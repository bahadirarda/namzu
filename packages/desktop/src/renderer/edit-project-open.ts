/**
 * Where the project row, its menu and its hover card ask for the Edit project dialog. The dialog
 * registers itself here once it is mounted; until one is, `openEditProject` answers false and the
 * caller falls back to the rename dialog, so "Edit" always leads somewhere.
 */
type Opener = (projectId: string) => void

let opener: Opener | undefined

/** The dialog's owner calls this once it can open; the returned function unregisters it. */
export function registerEditProjectOpener(next: Opener): () => void {
	opener = next
	return () => {
		if (opener === next) opener = undefined
	}
}

/** Opens the Edit project dialog; false when none is registered. */
export function openEditProject(projectId: string): boolean {
	if (!opener) return false
	opener(projectId)
	return true
}
