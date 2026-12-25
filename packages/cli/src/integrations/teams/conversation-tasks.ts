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

/** When a list was last written, as far as its records say. */
function lastWritten(tasks: readonly Task[]): number {
	return tasks.reduce(
		(last, task) => Math.max(last, task.completedAt ?? task.startedAt ?? task.createdAt),
		0,
	)
}

/**
 * The task list of a conversation, read from disk. A conversation whose teammates are on (a
 * project's own conversation always is) keeps it in its team's list and not in its own folder, so
 * both places are read and the one written last is the plan.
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
	const team = (
		await new FileTaskStore({
			listId: teamNameFor(String(sessionId)),
			rootDir: join(input.root, 'tasks'),
		}).list()
	).filter((task) => task.tenantId === undefined || task.tenantId === tenantId)
	return team.length > 0 && lastWritten(team) >= lastWritten(own) ? team : own
}
