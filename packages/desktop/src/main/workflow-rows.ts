import type { JobView, WorkflowRunView } from '../shared/protocol.js'

/** A run's id as the engine mints it: `w` and eight base-36 characters. */
export const isWorkflowRunId = (value: unknown): value is string =>
	typeof value === 'string' && /^w[0-9a-z]{8}$/.test(value)

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const STATES = new Set(['running', 'completed', 'failed', 'stopped'])

/**
 * A run read from the engine as a row of the Background tasks list, so the pane, the composer's
 * count, clearing and the quit warning treat it as the background work it is. The run itself rides
 * along for the row that draws it. Anything that is not a run the window can draw is dropped.
 */
export function workflowJobRow(raw: unknown): JobView | undefined {
	if (!record(raw) || !isWorkflowRunId(raw.runId) || typeof raw.name !== 'string') return undefined
	if (typeof raw.status !== 'string' || !STATES.has(raw.status)) return undefined
	if (typeof raw.startedAt !== 'number' || !Number.isFinite(raw.startedAt)) return undefined
	const run = raw as unknown as WorkflowRunView
	const ended = typeof run.endedAt === 'number' ? run.endedAt : undefined
	return {
		id: run.runId,
		command: run.name,
		status: run.status === 'running' ? 'running' : run.status === 'stopped' ? 'killed' : 'exited',
		startedAt: run.startedAt,
		...(ended !== undefined ? { completedAt: ended } : {}),
		...(run.status === 'completed'
			? { exitCode: 0 }
			: run.status === 'failed'
				? { exitCode: 1 }
				: {}),
		kind: 'workflow',
		description: typeof run.description === 'string' ? run.description : '',
		workflow: {
			...run,
			phases: Array.isArray(run.phases) ? run.phases : [],
			agents: Array.isArray(run.agents) ? run.agents : [],
		},
	}
}

/** The rows of a `namzu/workflows/list` answer; an answer in another shape lists none. */
export function workflowJobRows(reply: unknown): JobView[] {
	if (!record(reply) || !Array.isArray(reply.runs)) return []
	return reply.runs.flatMap((run) => {
		const row = workflowJobRow(run)
		return row ? [row] : []
	})
}
