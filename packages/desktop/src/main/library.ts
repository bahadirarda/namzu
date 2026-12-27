import { basename, relative } from 'node:path'
import {
	type LibraryFileView,
	type LibraryView,
	readLibraryFile,
} from '../shared/library-protocol.js'

/** A project whose saved conversations the Library reads. */
export interface LibraryProject {
	id: string
	path: string
	name: string
	chat?: boolean
}

export interface LibraryHost {
	/** The conversation as this app lists it, for the id the engine knows it by. */
	listedId(projectId: string, engineId: string): string
	/** The person deleted it, or archived it here: `true` for archived. */
	removed(sessionId: string): boolean | undefined
	/** The project this app has the conversation under, when it has it. */
	owner?(sessionId: string): string | undefined
}

/**
 * The engine's answer about several folders as the Library's one list, newest first. A file two
 * projects' conversations wrote is listed once, under the later one.
 */
export function libraryView(
	answer: unknown,
	projects: readonly LibraryProject[],
	host: LibraryHost,
): LibraryView {
	const given = (answer ?? {}) as { folders?: unknown; failed?: unknown }
	const byPath = new Map(projects.map((project) => [project.path, project]))
	const byId = new Map(projects.map((project) => [project.id, project]))
	const newest = new Map<string, LibraryFileView>()
	for (const group of Array.isArray(given.folders) ? given.folders : []) {
		const { folder, files } = (group ?? {}) as { folder?: unknown; files?: unknown }
		const project = byPath.get(String(folder))
		if (!project || !Array.isArray(files)) continue
		for (const raw of files) {
			const file = readLibraryFile(raw)
			if (!file) continue
			const sessionId = host.listedId(project.id, file.sessionId)
			const removed = host.removed(sessionId)
			// A deleted conversation produced nothing any more: its record is gone or going.
			if (removed === false) continue
			const before = newest.get(file.path)
			// Folders that share a history report the same file: the one that holds it names it.
			const inside = !relative(project.path, file.path).startsWith('..')
			if (before && (before.at > file.at || (before.at === file.at && !inside))) continue
			// Where the app has the conversation is where it opens.
			const under = byId.get(host.owner?.(sessionId) ?? '') ?? project
			newest.set(file.path, {
				...file,
				sessionId,
				name: basename(file.path),
				projectId: under.id,
				...(under.chat ? {} : { projectName: under.name }),
				...(removed ? { archived: true as const } : {}),
			})
		}
	}
	return {
		files: [...newest.values()].sort((a, b) => b.at.localeCompare(a.at)),
		failed: (Array.isArray(given.failed) ? given.failed : []).flatMap(
			(folder) => byPath.get(String(folder))?.name ?? [],
		),
	}
}
