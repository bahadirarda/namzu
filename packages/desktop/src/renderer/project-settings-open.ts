import type { ProjectSettingsSectionId } from './project-settings-sections.js'

export interface ProjectSettingsRequest {
	projectId: string
	section?: ProjectSettingsSectionId
}
type Listener = (request: ProjectSettingsRequest | undefined) => void
const listeners = new Set<Listener>()

/** Opens Project settings for one project; the menu, the hover card and the Edit dialog all call this. */
export function openProjectSettings(projectId: string, section?: ProjectSettingsSectionId): void {
	for (const listener of listeners) listener({ projectId, ...(section ? { section } : {}) })
}
export function onProjectSettingsRequest(listener: Listener): () => void {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}
