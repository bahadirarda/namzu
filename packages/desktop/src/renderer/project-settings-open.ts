/** Opens Project settings from anywhere without importing the dialog. Stand-in for the shell lane. */
export type ProjectSettingsSectionId = 'general' | 'memory' | 'environment' | 'usage' | 'advanced'
export interface ProjectSettingsRequest {
	projectId: string
	section?: ProjectSettingsSectionId
}
const listeners = new Set<(request: ProjectSettingsRequest | undefined) => void>()
export function openProjectSettings(projectId: string, section?: ProjectSettingsSectionId): void {
	for (const listener of listeners) listener({ projectId, ...(section ? { section } : {}) })
}
export function closeProjectSettings(): void {
	for (const listener of listeners) listener(undefined)
}
export function subscribeProjectSettings(
	listener: (request: ProjectSettingsRequest | undefined) => void,
): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}
