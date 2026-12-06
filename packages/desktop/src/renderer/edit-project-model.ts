import {
	type ProjectFoldersView,
	addFolderProblem,
	orderedFolders,
	sameFolder,
} from '../shared/project-folders-protocol.js'

/** What the Edit project dialog holds between opening and Save. */
export interface EditProjectDraft {
	name: string
	/** The folders in the order shown; the first is the primary. */
	folders: string[]
}

export function draftFromView(name: string, view: ProjectFoldersView): EditProjectDraft {
	return { name, folders: orderedFolders(view) }
}

/** The last part of a path, for the row's title; the whole path when it has none. */
export function folderLabel(path: string): string {
	const parts = path.replace(/\\/g, '/').replace(/\/+$/, '').split('/')
	return parts[parts.length - 1] || path
}

/**
 * Adds what the native dialog returned. A folder that is already there, or nests with one that
 * is, is left out and named in `problems`, one line each, so the person sees why.
 */
export function addFolders(
	draft: EditProjectDraft,
	picked: readonly string[],
	caseInsensitive: boolean,
): { draft: EditProjectDraft; problems: string[] } {
	const folders = [...draft.folders]
	const problems: string[] = []
	for (const path of picked) {
		const problem = addFolderProblem(folders, path, caseInsensitive)
		if (problem) problems.push(`${folderLabel(path)}: ${problem}`)
		else folders.push(path)
	}
	return { draft: { ...draft, folders }, problems }
}

/** Moves a folder to the front: it becomes the primary. */
export function makePrimary(draft: EditProjectDraft, folder: string): EditProjectDraft {
	if (!draft.folders.includes(folder)) return draft
	return { ...draft, folders: [folder, ...draft.folders.filter((item) => item !== folder)] }
}

/**
 * Takes a folder off the list. The project's own folder cannot go: it is where the project
 * keeps its conversations, so taking it away means removing the project.
 */
export function removeFolder(
	draft: EditProjectDraft,
	folder: string,
	root: string,
	caseInsensitive: boolean,
): EditProjectDraft {
	if (sameFolder(folder, root, caseInsensitive)) return draft
	return { ...draft, folders: draft.folders.filter((item) => item !== folder) }
}

export function isDirty(draft: EditProjectDraft, original: EditProjectDraft): boolean {
	return (
		draft.name.trim() !== original.name.trim() ||
		JSON.stringify(draft.folders) !== JSON.stringify(original.folders)
	)
}
