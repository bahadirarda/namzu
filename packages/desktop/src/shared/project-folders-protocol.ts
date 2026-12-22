import type { ProjectView } from './protocol.js'

/** The most folders one project can carry, its own included. */
export const PROJECT_FOLDERS_LIMIT = 16
/** The title of the native folder dialog the Edit project dialog opens. */
export const PROJECT_ROOT_PICK_TITLE = 'Select Project Root'
const DEFAULT_PICK_TITLE = 'Add a folder'
const LONGEST_PATH = 4096
const LONGEST_TITLE = 120

/** What the person asked the native folder dialog for. */
export interface PickFolderOptions {
	title?: string
	multiple?: boolean
}

/** The folders of a project: its own (`root`, where it works) and the others it can read and edit. */
export interface ProjectFoldersView {
	root: string
	/** The folder listed first. Conversations keep working from `root`; see the page on project folders. */
	primary: string
	/** The folders besides `root`, in the order they were added. */
	extra: string[]
}

/** What the Edit project dialog sends when the person presses Save. */
export interface SaveProjectInput {
	name: string
	/** A whole folder list. The dialog no longer sends one, and the app does not write it. */
	folders?: string[]
}

export interface SaveProjectResult {
	project: ProjectView
	folders: ProjectFoldersView
	/** Said to the person when part of the save did not happen. */
	note?: string
}

/** The options of `pickFolder`, checked: anything else is the plain single-folder dialog. */
export function readPickFolderOptions(value: unknown): { title: string; multiple: boolean } {
	const fallback = { title: DEFAULT_PICK_TITLE, multiple: false }
	if (value === undefined || value === null) return fallback
	if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a folder.')
	const { title, multiple } = value as Record<string, unknown>
	if (title !== undefined && (typeof title !== 'string' || title.length > LONGEST_TITLE))
		throw new Error('Choose a folder.')
	if (multiple !== undefined && typeof multiple !== 'boolean') throw new Error('Choose a folder.')
	return { title: title?.trim() ? title : DEFAULT_PICK_TITLE, multiple: multiple === true }
}

/** Checks what came over the bridge; says in plain words what is wrong. */
export function readSaveProjectInput(value: unknown): SaveProjectInput {
	if (!value || typeof value !== 'object' || Array.isArray(value))
		throw new Error('Choose the project to save.')
	const { name, folders } = value as Record<string, unknown>
	if (typeof name !== 'string') throw new Error('Give the project a name.')
	if (folders === undefined) return { name }
	if (!Array.isArray(folders) || folders.length === 0)
		throw new Error('A project needs at least one folder.')
	if (folders.length > PROJECT_FOLDERS_LIMIT)
		throw new Error(`A project can carry ${PROJECT_FOLDERS_LIMIT} folders at most.`)
	for (const folder of folders)
		if (typeof folder !== 'string' || folder.length === 0 || folder.length > LONGEST_PATH)
			throw new Error('Each folder must be a full path.')
	return { name, folders: folders as string[] }
}

function simple(path: string, caseInsensitive: boolean): string {
	const slashed = path.replace(/\\/g, '/').replace(/\/+$/, '')
	return caseInsensitive ? slashed.toLowerCase() : slashed
}

/** True when `inner` is `outer` itself or lies below it. */
export function folderInside(outer: string, inner: string, caseInsensitive: boolean): boolean {
	const a = simple(outer, caseInsensitive)
	const b = simple(inner, caseInsensitive)
	return a === b || b.startsWith(`${a}/`)
}

export function sameFolder(a: string, b: string, caseInsensitive: boolean): boolean {
	return simple(a, caseInsensitive) === simple(b, caseInsensitive)
}

/**
 * Why a folder cannot join the list, in words for the person; undefined when it can. A folder is
 * refused when the list already has it, or holds it, or lies inside one it has: the engine reaches
 * a folder's contents already, so the second entry would say nothing new.
 */
export function addFolderProblem(
	list: readonly string[],
	folder: string,
	caseInsensitive: boolean,
): string | undefined {
	if (list.length >= PROJECT_FOLDERS_LIMIT)
		return `A project can carry ${PROJECT_FOLDERS_LIMIT} folders at most.`
	for (const known of list) {
		if (sameFolder(known, folder, caseInsensitive)) return 'This folder is already in the project.'
		if (folderInside(known, folder, caseInsensitive))
			return 'This folder is inside a folder the project already has.'
		if (folderInside(folder, known, caseInsensitive))
			return 'This folder holds a folder the project already has.'
	}
	return undefined
}

/** The whole list again: the first problem of a list that came back from the dialog, if any. */
export function foldersProblem(
	root: string,
	folders: readonly string[],
	caseInsensitive: boolean,
): string | undefined {
	if (folders.length === 0) return 'A project needs at least one folder.'
	if (!folders.some((folder) => sameFolder(folder, root, caseInsensitive)))
		return 'The project folder stays in the list. Remove the project to take it away.'
	const seen: string[] = []
	for (const folder of folders) {
		const problem = addFolderProblem(seen, folder, caseInsensitive)
		if (problem) return problem
		seen.push(folder)
	}
	return undefined
}

/** The list the dialog shows: the primary first, then the project folder, then the rest. */
export function orderedFolders(view: ProjectFoldersView): string[] {
	const rest = [view.root, ...view.extra].filter((folder) => folder !== view.primary)
	return [view.primary, ...rest]
}

/** The view a saved list comes to: the first folder is the primary, the project folder is `root`. */
export function viewFromOrdered(root: string, ordered: readonly string[]): ProjectFoldersView {
	const primary = ordered[0] ?? root
	return { root, primary, extra: ordered.filter((folder) => folder !== root) }
}
