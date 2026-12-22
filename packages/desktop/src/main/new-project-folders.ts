import { stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	NEW_PROJECT_BRIEF_LIMIT,
	NEW_PROJECT_FOLDER_LIMIT,
	type ProjectFolderChoice,
	newProjectIconFrom,
	newProjectNameProblem,
} from '../shared/new-project-form.js'
import { folderInside } from '../shared/project-folders-protocol.js'
import type { ProjectIcon } from '../shared/project-settings-protocol.js'

// Room for a full form and a few choices the person took back.
const KEPT_PER_WINDOW = 11

/**
 * The folders a window chose for the new-project form. The form shows a folder the person picked
 * in the system dialog, or dropped on the box; `createProject` takes a folder only when it is on
 * this list for the same window, so the renderer cannot hand main a path nobody chose.
 */
export function createNewProjectFolders(
	isFolder: (path: string) => Promise<boolean> = defaultIsFolder,
) {
	const chosen = new Map<string, string[]>()
	return {
		/** Remembers a chosen or dropped folder; refuses a path that is not a folder. */
		async remember(windowId: string, path: unknown): Promise<ProjectFolderChoice> {
			if (typeof path !== 'string' || !isAbsolute(path) || path.length > 4096)
				throw new ExpectedHostAnswer('Choose a folder.')
			if (!(await isFolder(path))) throw new ExpectedHostAnswer('That is not a folder.')
			const kept = (chosen.get(windowId) ?? []).filter((item) => item !== path)
			kept.push(path)
			chosen.set(windowId, kept.slice(-KEPT_PER_WINDOW))
			return { path, name: basename(path) || path }
		},
		/** Takes the folders a create asks for; one that was never chosen in this window is refused. */
		take(windowId: string, paths: readonly unknown[]): string[] {
			const kept = chosen.get(windowId) ?? []
			const taken: string[] = []
			for (const path of paths) {
				if (typeof path !== 'string' || !kept.includes(path))
					throw new ExpectedHostAnswer('Choose the folder again.')
				taken.push(path)
			}
			return taken
		},
		/** Forgets what a window chose once its create has finished. */
		forget(windowId: string, paths: readonly string[]): void {
			const kept = (chosen.get(windowId) ?? []).filter((item) => !paths.includes(item))
			if (kept.length === 0) chosen.delete(windowId)
			else chosen.set(windowId, kept)
		},
		closeWindow(windowId: string): void {
			chosen.delete(windowId)
		},
	}
}

async function defaultIsFolder(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isDirectory()
	} catch {
		return false
	}
}

/**
 * The folders after the first, resolved, or a refusal in words. Run before anything is made, so a
 * refusal leaves the form as it was. A broad folder is never given this way, and no folder may hold
 * another one: a grant already covers the folders inside it.
 */
export async function furtherProjectFolders(
	chosen: readonly string[],
	deps: {
		canonical: (path: string) => Promise<string>
		broad: (path: string) => boolean
		caseInsensitive: boolean
	},
): Promise<string[]> {
	if (chosen.length < 2) return []
	const paths = await Promise.all(chosen.map((path) => deps.canonical(path)))
	const label = (path: string) => basename(path) || path
	for (const [index, path] of paths.entries()) {
		if (index > 0 && deps.broad(path))
			throw new ExpectedHostAnswer(
				`“${label(path)}” is too broad to use without asking. Choose a folder for this work.`,
			)
		const covering = paths
			.slice(0, index)
			.find(
				(other) =>
					folderInside(other, path, deps.caseInsensitive) ||
					folderInside(path, other, deps.caseInsensitive),
			)
		if (covering !== undefined)
			throw new ExpectedHostAnswer(
				`“${label(covering)}” and “${label(path)}” overlap: a folder includes the folders inside it. Remove one of them.`,
			)
	}
	return paths.slice(1)
}

/** What a create asked for, checked: the name trimmed, the goal text, the folders named. */
export function readNewProjectInput(input: unknown): {
	name: string
	brief: string
	folders: unknown[]
	icon?: ProjectIcon
} {
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new Error('Invalid project.')
	const { name, brief, folders, icon } = input as Record<string, unknown>
	if (typeof name !== 'string') throw new ExpectedHostAnswer('Give the project a name.')
	const problem = newProjectNameProblem(name)
	if (problem) throw new ExpectedHostAnswer(problem)
	if (brief !== undefined && typeof brief !== 'string') throw new Error('Invalid project.')
	if ((brief ?? '').length > NEW_PROJECT_BRIEF_LIMIT)
		throw new ExpectedHostAnswer(`Use ${NEW_PROJECT_BRIEF_LIMIT} characters or fewer.`)
	if (
		folders !== undefined &&
		(!Array.isArray(folders) || folders.length > NEW_PROJECT_FOLDER_LIMIT)
	)
		throw new Error('Invalid project.')
	const chosenIcon = newProjectIconFrom(icon)
	return {
		name: name.trim(),
		brief: (brief ?? '').trim(),
		folders: folders ?? [],
		...(chosenIcon ? { icon: chosenIcon } : {}),
	}
}
