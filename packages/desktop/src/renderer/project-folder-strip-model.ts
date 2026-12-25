import type { ProjectAccessView } from '../shared/project-usage-protocol.js'
import type { ProjectView } from '../shared/protocol.js'

// The folder chip, the "No folder yet" card, the composer's folder words and the Default folder
// line are no longer drawn. Their words and functions below (all but the consent and `baseName`)
// stay only until the test that reads them is rewritten.
export const NO_FOLDER_LABEL = 'No folder yet'
export const NO_FOLDER_CARD_TEXT =
	'Conversations, research, web and documents work now, kept in this project’s own files. Give access to a folder when conversations should change code.'

/** The words of the consent a person reads before a folder is given. */
export const GRANT_CONSENT = {
	title: 'Give this project access to a folder?',
	confirm: 'Give access',
	cancel: 'Cancel',
} as const

export interface FolderChip {
	/** What the chip says. */
	label: string
	/** The full path, when there is one. */
	title?: string
	/** True while the project has no folder: the chip is drawn as a placeholder. */
	empty: boolean
}

export const baseName = (path: string): string => {
	const parts = path.split(/[\\/]+/).filter(Boolean)
	return parts[parts.length - 1] ?? path
}

/** The folders Namzu may use now, own folder included: revoked ones are not counted. */
function activePaths(access?: Pick<ProjectAccessView, 'folders'>): string[] {
	return (access?.folders ?? []).filter((folder) => folder.state === 'active').map((f) => f.path)
}

/**
 * The folder chip of a project. A project with a folder names it; one with several says how many.
 * A project with none says so. `access` is what the Environment page lists; it is undefined until
 * it has been read, which draws like no folders given.
 */
export function folderChip(
	project: Pick<ProjectView, 'path' | 'folderless'>,
	access?: Pick<ProjectAccessView, 'folders'>,
): FolderChip {
	const paths = activePaths(access)
	if (project.folderless) {
		if (paths.length === 0) return { label: NO_FOLDER_LABEL, empty: true }
		return {
			label: paths.length > 1 ? `${paths.length} folders` : baseName(paths[0] as string),
			title: paths.join('\n'),
			empty: false,
		}
	}
	const own = baseName(project.path)
	const others = paths.filter((path) => path !== project.path)
	return {
		label: others.length > 0 ? `${others.length + 1} folders` : own,
		title: [project.path, ...others].join('\n'),
		empty: false,
	}
}

/** True when the "No folder yet" card is drawn: the project has none, and none was given since. */
export function showNoFolderCard(
	project: Pick<ProjectView, 'folderless'>,
	access?: Pick<ProjectAccessView, 'folders'>,
): boolean {
	return project.folderless === true && activePaths(access).length === 0
}

/**
 * What the composer footer says after the project's name. A project with no folder says so; one
 * with folders says where the work runs.
 */
export function footerPlace(
	project: Pick<ProjectView, 'folderless'> | undefined,
	access: Pick<ProjectAccessView, 'folders'> | undefined,
	computerLabel: string,
): string {
	if (project?.folderless && activePaths(access).length === 0) return 'No folder'
	return computerLabel
}

export function startLabel(start: ProjectAccessView['start'] | { kind: 'ask' }): string {
	if (start.kind === 'ask') return 'Ask every time'
	if (start.kind === 'folder') return baseName(start.path)
	return 'Project files'
}
