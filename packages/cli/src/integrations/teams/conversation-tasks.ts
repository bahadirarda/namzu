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
 * When each task file in this folder was last written, by file name; both stores name the file of a
 * task `<id>.json`. The folder's own time is not read: a refused claim makes and removes a lock file
 * beside the tasks.
 */
async function taskFileTimes(directory: string): Promise<Map<string, number>> {
	const unlessGone = <T>(read: Promise<T>) =>
		read.catch((error: NodeJS.ErrnoException) => {
			// Removed since the folder was read, or a folder that was never made.
			if (error.code === 'ENOENT') return undefined
			throw error
		})
	const names = (await unlessGone(readdir(directory))) ?? []
	const times = new Map<string, number>()
	await Promise.all(
		names
			.filter((name) => name.endsWith('.json'))
			.map(async (name) => {
				const at = (await unlessGone(stat(join(directory, name))))?.mtimeMs
				if (at !== undefined) times.set(name, at)
			}),
	)
	return times
}

function newest(times: Iterable<number | undefined>): number | undefined {
	const written = [...times].filter((at) => at !== undefined)
	return written.length > 0 ? Math.max(...written) : undefined
}

/** When the files of these records, and of no other in the folder, were last written. */
function lastWritten(
	times: ReadonlyMap<string, number>,
	tasks: readonly Task[],
): number | undefined {
	return newest(tasks.map((task) => times.get(`${task.id}.json`)))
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
 * the one whose task files were written last is the plan: an edit counts as much as a new task. Only
 * the files of the records a list shows count. An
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
	const teamTimes = await taskFileTimes(team.directory)
	const ownAt =
		own.length > 0
			? lastWritten(await taskFileTimes(input.paths.tasks({ sessionId })), own)
			: undefined
	// Only a list that can be the plan is read, so a damaged record in an older one stops nothing.
	const anyTeamAt = newest(teamTimes.values())
	if (anyTeamAt === undefined || (ownAt !== undefined && ownAt > anyTeamAt)) return own
	const tasks = (await team.listStrict()).filter(
		(task) => task.tenantId === undefined || task.tenantId === tenantId,
	)
	if (tasks.length === 0) return own
	const teamAt = lastWritten(teamTimes, tasks)
	if (ownAt === undefined || teamAt === undefined) return tasks
	if (ownAt > teamAt || (ownAt === teamAt && lastRecorded(own) > lastRecorded(tasks))) return own
	return tasks
}
