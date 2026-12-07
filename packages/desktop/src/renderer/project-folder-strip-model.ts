import type { ProjectAccessView } from '../shared/project-usage-protocol.js'
import type { ProjectView } from '../shared/protocol.js'

export const NO_FOLDER_LABEL = 'No folder yet'
export const NO_FOLDER_CARD_TEXT =
	'No folder yet. Chat, research, web and documents work now, kept in this project’s own files. Give access to a folder when conversations should change code.'
export const GIVE_ACCESS_LABEL = 'Give access to a folder'

export interface FolderChip {
	/** What the chip says. */
	label: string
	/** The full path, when there is one. */
	title?: string
	/** True while the project has no folder: the chip is drawn as a placeholder. */
	empty: boolean
}

const baseName = (path: string): string => {
	const parts = path.split(/[\\/]+/).filter(Boolean)
	return parts[parts.length - 1] ?? path
}

/**
 * The folder chip of a project. A project with a folder names it; one with several names the first
 * and counts the rest. A project with none says so. `access` is what the Environment page lists;
 * it is undefined until it has been read, which draws like no extra folders.
 */
export function folderChip(
	project: Pick<ProjectView, 'path' | 'folderless'>,
	access?: Pick<ProjectAccessView, 'folders'>,
): FolderChip {
	const extra = (access?.folders ?? []).map((folder) => folder.path)
	if (project.folderless) {
		const [first] = extra
		if (!first) return { label: NO_FOLDER_LABEL, empty: true }
		return {
			label: extra.length > 1 ? `${baseName(first)} +${extra.length - 1}` : baseName(first),
			title: extra.join('\n'),
			empty: false,
		}
	}
	const own = baseName(project.path)
	return {
		label: extra.length > 0 ? `${own} +${extra.length}` : own,
		title: [project.path, ...extra].join('\n'),
		empty: false,
	}
}

/** True when the "No folder yet" card is drawn: the project has none, and none was given since. */
export function showNoFolderCard(
	project: Pick<ProjectView, 'folderless'>,
	access?: Pick<ProjectAccessView, 'folders'>,
): boolean {
	return project.folderless === true && (access?.folders.length ?? 0) === 0
}
