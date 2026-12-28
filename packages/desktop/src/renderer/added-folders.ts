/**
 * The folders added to a project, as the window uses them: which whole paths are files of the
 * project, and which repository Changes and Commit work in.
 */
import { useEffect, useState } from 'react'
import type { DesktopApi, ProjectRepositoryView } from '../shared/protocol.js'
import type { WorkingTreeSource } from './changes-review/review.js'
import { unlessSlow } from './compare-reply.js'
import { subscribeProjectAccess } from './project-access-store.js'
import { useStateKey } from './view-state.js'

const slashed = (path: string) => path.replaceAll('\\', '/')

/** The added folder a whole path is in, the innermost one; undefined for any other path. */
export function addedFolderHolding(folders: readonly string[], path: string): string | undefined {
	const asked = slashed(path)
	return folders
		.filter((folder) => asked === folder || asked.startsWith(`${folder}/`))
		.sort((left, right) => right.length - left.length)[0]
}

const NO_FOLDERS: readonly string[] = []

/** Changes each time a folder is given to a project or taken away, from anywhere in the window. */
function useAccessMoved(): number {
	const [moved, setMoved] = useState(0)
	useEffect(() => subscribeProjectAccess(() => setMoved((value) => value + 1)), [])
	return moved
}

/**
 * The added folders of the project the Files pane shows. `moved` is anything whose change says
 * they may have changed; they are read again then.
 */
export function useAddedFolders(
	api: DesktopApi,
	projectId: string | undefined,
	moved: string,
): readonly string[] {
	const [held, setHeld] = useState<{
		projectId: string
		folders: readonly string[]
	}>()
	const read = api.projectAddedFolders
	const access = useAccessMoved()
	// biome-ignore lint/correctness/useExhaustiveDependencies: `moved` and `access` ask again.
	useEffect(() => {
		if (!projectId || !read) return
		let current = true
		read(projectId).then(
			(folders) => {
				if (!current) return
				setHeld((before) =>
					before?.projectId === projectId && before.folders.join('\n') === folders.join('\n')
						? before
						: { projectId, folders },
				)
			},
			// A project that is not ready lists no added folders; it is asked again when it moves.
			() => {},
		)
		return () => {
			current = false
		}
	}, [projectId, read, moved, access])
	return held && held.projectId === projectId ? held.folders : NO_FOLDERS
}

/** The repository Changes shows, and the others it can be asked to show. */
export interface RepositoryChoice {
	/** Only when there is more than one, so there is something to choose. */
	rows: readonly ProjectRepositoryView[]
	selected: ProjectRepositoryView
	choose: (folder: string | undefined) => void
	/** Opens the commit of the repository shown; absent where nothing can be committed from here. */
	commit?: () => void
}

/**
 * The repositories of the project and the one chosen for a conversation; undefined while there is
 * nothing but the project's own folder, where Changes is as it has always been.
 */
export function useRepositoryChoice(
	api: DesktopApi,
	projectId: string | undefined,
	owner: string | undefined,
	moved: string,
): RepositoryChoice | undefined {
	const [held, setHeld] = useState<{
		projectId: string
		rows: ProjectRepositoryView[]
	}>()
	const [stored, store] = useStateKey(`namzu.changes.repository.${owner ?? ''}`)
	const read = api.projectRepositories
	const access = useAccessMoved()
	// biome-ignore lint/correctness/useExhaustiveDependencies: `moved` and `access` ask again.
	useEffect(() => {
		if (!projectId || !read) return
		let current = true
		read(projectId).then(
			(rows) => {
				if (current) setHeld({ projectId, rows })
			},
			() => {
				if (current) setHeld({ projectId, rows: [] })
			},
		)
		return () => {
			current = false
		}
	}, [projectId, read, moved, access])
	const rows = held && held.projectId === projectId ? held.rows : []
	const selected = rows.find((row) => (row.folder ?? '') === (stored ?? '')) ?? rows[0]
	// The project's own folder alone is no choice, and is read the way it is without any of this.
	if (!selected || (rows.length < 2 && selected.folder === undefined)) return undefined
	return { rows, selected, choose: (folder) => store(folder ?? '') }
}

/** Changes of one added folder: the same reads and writes, each naming that folder. */
export function repositorySource(
	api: DesktopApi,
	projectId: string,
	folder: string,
): WorkingTreeSource | undefined {
	const { projectChanges, projectDiff, projectCompare } = api
	const { projectIndexChanges, projectIndexDiff, projectChange } = api
	if (!projectChanges || !projectDiff) return undefined
	return {
		// A revert is kept by folder, so one repository's is never offered in another.
		projectId: `${projectId}|${folder}`,
		changes: () => projectChanges(projectId, folder),
		diff: (path) => projectDiff(projectId, path, folder),
		compare: projectCompare
			? (request) => projectCompare(projectId, request, folder).then(unlessSlow)
			: undefined,
		index:
			projectIndexChanges && projectIndexDiff && projectChange
				? {
						changes: (scope) => projectIndexChanges(projectId, scope, folder),
						diff: (scope, path) => projectIndexDiff(projectId, scope, path, folder),
						change: (request) => projectChange(projectId, request, folder),
					}
				: undefined,
	}
}
