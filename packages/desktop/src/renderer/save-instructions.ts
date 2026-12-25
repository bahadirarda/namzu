import { PROJECT_INSTRUCTIONS_LIMIT } from '../shared/project-settings-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'

/**
 * Saves a project's instructions for a person who is leaving: it rejects, and the text stays in its
 * editor, when it is too long or the file changed since it was read.
 */
export async function saveUnchangedInstructions(
	api: DesktopApi,
	projectId: string,
	text: string,
	revision: string,
): Promise<void> {
	if (!api.saveProjectInstructions || text.length > PROJECT_INSTRUCTIONS_LIMIT)
		throw new Error('These instructions can’t be saved as they are.')
	const outcome = await api.saveProjectInstructions(projectId, text, revision)
	if (outcome === 'changed') throw new Error('The instructions file changed on disk.')
}
