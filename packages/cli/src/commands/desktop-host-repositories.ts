/**
 * The repositories Desktop's Changes and Commit can work in: the folder the conversation works in
 * and each folder added to the project. A request names one by its path, and only a folder the app
 * sent for this project is accepted: a path from the window is never trusted on its own.
 */
import { realpathSync } from 'node:fs'
import { basename } from 'node:path'
import { sentProjectFolders } from './desktop-project-folders.js'

export const REPOSITORIES_METHOD = 'namzu/project/repositories'

export interface ProjectRepository {
	/** The added folder; absent for the folder the conversation works in. */
	readonly folder?: string
	readonly name: string
	/** Null on a detached HEAD. */
	readonly branch: string | null
}

/** The added folder of `cwd` that `value` names, as the engine holds it; undefined when it is none. */
export function addedFolderOf(cwd: string, value: unknown): string | undefined {
	if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return undefined
	const sent = sentProjectFolders(cwd) ?? []
	if (sent.includes(value)) return value
	try {
		const real = realpathSync(value)
		return sent.find((folder) => folder === real)
	} catch {
		return undefined
	}
}

/**
 * Each of the folders that is a Git repository, the conversation's own first. `gitAt` answers the
 * branch of a folder, or null where there is no repository.
 */
export async function projectRepositories(
	cwd: string,
	own: string,
	gitAt: (folder: string) => Promise<{ readonly branch: string | null } | null>,
): Promise<ProjectRepository[]> {
	const folders = [undefined, ...(sentProjectFolders(cwd) ?? [])]
	const found = await Promise.all(
		folders.map(async (folder): Promise<ProjectRepository | undefined> => {
			const git = await gitAt(folder ?? own)
			if (!git) return undefined
			return {
				...(folder === undefined ? {} : { folder }),
				name: basename(folder ?? own),
				branch: git.branch,
			}
		}),
	)
	return found.filter((row): row is ProjectRepository => row !== undefined)
}
