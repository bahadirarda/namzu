import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
	DiskTaskStore,
	FileTaskStore,
	type SessionId,
	type SessionPaths,
	type Task,
	type TenantId,
} from '@namzu/sdk'
import { teamNameFor } from './runner.js'

/** What a task list's folder holds and when it was last changed. Undefined without the folder. */
async function listFolder(
	directory: string,
): Promise<{ names: string[]; changedAt: number } | undefined> {
	const changedAt = async (path: string) => {
		try {
			return (await stat(path)).mtimeMs
		} catch (error) {
			// Removed since the folder was read, or a folder that was never made.
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
			throw error
		}
	}
	// Adding and removing a task changes the folder's own time; rewriting one changes the file's.
	const folderChanged = await changedAt(directory)
	if (folderChanged === undefined) return undefined
	const names = await readdir(directory)
	const times = await Promise.all(
		names.filter((name) => name.endsWith('.json')).map((name) => changedAt(join(directory, name))),
	)
	return { names, changedAt: Math.max(folderChanged, ...times.filter((at) => at !== undefined)) }
}

/**
 * The task list of a conversation, read from disk. A conversation whose teammates are on (a
 * project's own conversation always is) keeps it in its team's list and not in its own folder, so
 * the one changed last is the plan: an edit and a removed task count as much as a new one. The read
 * is complete or it fails; a record that cannot be read is never shown as a task that went away.
 */
export async function readConversationTasks(input: {
	readonly root: string
	readonly paths: SessionPaths
	readonly tenantId: TenantId
	readonly sessionId: SessionId
}): Promise<Task[]> {
	const { sessionId, tenantId } = input
	const team = new FileTaskStore({
		listId: teamNameFor(String(sessionId)),
		rootDir: join(input.root, 'tasks'),
	})
	const teamFolder = await listFolder(team.directory)
	const ownFolder = await listFolder(input.paths.tasks({ sessionId }))
	// A team list that never held a task has no say: its mark stays after the last one is removed.
	const teamUsed = teamFolder?.names.some(
		(name) => name === '.highwatermark' || name.endsWith('.json'),
	)
	if (teamFolder && teamUsed && teamFolder.changedAt >= (ownFolder?.changedAt ?? 0)) {
		const all = await team.listStrict()
		const tasks = all.filter((task) => task.tenantId === undefined || task.tenantId === tenantId)
		// A list holding only another tenant's tasks is not this conversation's plan.
		if (tasks.length > 0 || all.length === 0) return tasks
	}
	return (
		await new DiskTaskStore({ paths: input.paths, session: { sessionId }, tenantId }).listStrict({
			sessionId,
		})
	).filter((task) => task.sessionId === sessionId && task.tenantId === tenantId)
}
