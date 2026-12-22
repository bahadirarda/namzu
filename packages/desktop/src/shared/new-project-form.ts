import {
	PROJECT_ICON_COLORS,
	PROJECT_ICON_NAMES,
	type ProjectIcon,
} from './project-settings-protocol.js'

/**
 * The new-project form's rules, in one place so the screen and the main process say the same
 * sentence. Pure: no file system and no window.
 */
export const NEW_PROJECT_NAME_LIMIT = 80
export const NEW_PROJECT_BRIEF_LIMIT = 2000
/** The most folders the form takes: the one the project works in and the ones it may also reach. */
export const NEW_PROJECT_FOLDER_LIMIT = 8
export const NEW_PROJECT_NAME_EXAMPLE = 'Copenhagen Trip'

/** What the form sends to `createProject`. */
export interface NewProjectInput {
	name: string
	/** What the person wants to work on; saved as the project's goal in the app, not in a folder. */
	brief?: string
	/**
	 * Folders the person chose, each from `pickProjectFolder`. The project works in the first; it is
	 * given the others, each after the person agreed to that in the form.
	 */
	folders?: string[]
	/** The icon and colour the person picked; absent keeps the default. */
	icon?: ProjectIcon
}

/** The icon the form sent, or undefined when there is none; a value that is not one of ours is refused. */
export function newProjectIconFrom(value: unknown): ProjectIcon | undefined {
	if (value === undefined || value === null) return undefined
	if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid project.')
	const { name, color } = value as Record<string, unknown>
	if (
		!PROJECT_ICON_NAMES.includes(name as ProjectIcon['name']) ||
		!PROJECT_ICON_COLORS.includes(color as ProjectIcon['color'])
	)
		throw new Error('Invalid project.')
	return { name, color } as ProjectIcon
}

/** A folder `pickProjectFolder` answered with. */
export interface ProjectFolderChoice {
	path: string
	name: string
	/** A drive, home or system folder: it can be the folder a project works in, never an extra one. */
	broad?: true
}

/** Why a project name is refused, in words for the person; undefined when it is fine. */
export function newProjectNameProblem(name: string): string | undefined {
	const trimmed = name.trim()
	if (trimmed.length === 0) return 'Give the project a name.'
	if (trimmed.length > NEW_PROJECT_NAME_LIMIT)
		return `Use ${NEW_PROJECT_NAME_LIMIT} characters or fewer for the name.`
	for (const char of trimmed) {
		const code = char.codePointAt(0) ?? 0
		if (code < 0x20 || code === 0x7f) return 'The name cannot contain control characters.'
	}
	return undefined
}

/** Create stays off until the name is filled in and valid. */
export function canCreateProject(name: string, busy = false): boolean {
	return !busy && newProjectNameProblem(name) === undefined
}

/** The problem with the goal text, or undefined. */
export function newProjectBriefProblem(brief: string): string | undefined {
	return brief.length > NEW_PROJECT_BRIEF_LIMIT
		? `Use ${NEW_PROJECT_BRIEF_LIMIT} characters or fewer.`
		: undefined
}
