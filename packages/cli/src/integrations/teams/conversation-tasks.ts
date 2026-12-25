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

/**
 * When a task file of the list in this folder was last written; undefined when it holds none. The
 * folder's own time is not read: a refused claim makes and removes a lock file beside the tasks.
 */
async function newestTaskFile(directory: string): Promise<number | undefined> {
	const unlessGone = <T>(read: Promise<T>) =>
		read.catch((error: NodeJS.ErrnoException) => {
			// Removed since the folder was read, or a folder that was never made.
			if (error.code === 'ENOENT') return undefined
			throw error
		})
	const names = (await unlessGone(readdir(directory))) ?? []
	const times = await Promise.all(
		names
			.filter((name) => name.endsWith('.json'))
			.map(async (name) => (await unlessGone(stat(join(directory, name))))?.mtimeMs),
	)
	const written = times.filter((at) => at !== undefined)
	return written.length > 0 ? Math.max(...written) : undefined
}

/** The latest time the records themselves name: what settles two lists written at the same moment. */
function lastRecorded(tasks: readonly Task[]): number {
	return tasks.reduce(
		(last, task) => Math.max(last, task.completedAt ?? task.startedAt ?? task.createdAt),
		0,
	)
}

/**
 * The task list of a conversation, read from disk. A conversation whose teammates are on (a
 * project's own conversation always is) keeps it in its team's list and not in its own folder, so
 * the one whose task files were written last is the plan: an edit counts as much as a new task. An
 * empty list never replaces one that holds tasks. The read is complete or it fails; a record that
 * cannot be read is never shown as a task that went away.
 */
export async function readConversationTasks(input: {
	readonly root: string
	readonly paths: SessionPaths
	readonly tenantId: TenantId
	readonly sessionId: SessionId
}): Promise<Task[]> {
	const { sessionId, tenantId } = input
	const own = (
		await new DiskTaskStore({ paths: input.paths, session: { sessionId }, tenantId }).listStrict({
			sessionId,
		})
	).filter((task) => task.sessionId === sessionId && task.tenantId === tenantId)
	const team = new FileTaskStore({
		listId: teamNameFor(String(sessionId)),
		rootDir: join(input.root, 'tasks'),
	})
	const teamAt = await newestTaskFile(team.directory)
	const ownAt = own.length > 0 ? await newestTaskFile(input.paths.tasks({ sessionId })) : undefined
	// Only a list that can be the plan is read, so a damaged record in an older one stops nothing.
	if (teamAt === undefined || (ownAt !== undefined && ownAt > teamAt)) return own
	const tasks = (await team.listStrict()).filter(
		(task) => task.tenantId === undefined || task.tenantId === tenantId,
	)
	if (tasks.length === 0 || (ownAt === teamAt && lastRecorded(own) > lastRecorded(tasks)))
		return own
	return tasks
}
