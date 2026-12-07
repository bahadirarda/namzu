/**
 * How a call to the `workflow` tool reads in the transcript: the run it started (from the engine's
 * label for the result) and the words of its row. Pure, and free of the layout code so the row
 * presentation can use it.
 */

/**
 * The launch receipt's first line: `Workflow "<name>" started in the background as <id>`, with or
 * without the full stop the model's receipt ends it with (a live result arrives as the receipt's
 * own text, a saved one as the engine's label).
 */
const LAUNCH_LABEL = /^Workflow ("(?:[^"\\]|\\.)*") started in the background as (w[0-9a-z]{8})\.?$/

export interface WorkflowLaunch {
	name: string
	runId: string
}

/** The run a `workflow` call started, read from the engine's label for its result; undefined before it started. */
export function workflowLaunchOf(label: string | undefined): WorkflowLaunch | undefined {
	const found = label ? LAUNCH_LABEL.exec(label.trim()) : null
	if (!found) return undefined
	try {
		const name: unknown = JSON.parse(found[1] as string)
		return typeof name === 'string' && found[2] ? { name, runId: found[2] } : undefined
	} catch {
		return undefined
	}
}

export type WorkflowCallState =
	| 'waiting'
	| 'running'
	| 'completed'
	| 'failed'
	| 'cancelled'
	| 'interrupted'
	| 'skipped'
	| 'declined'

/** The row's words in two parts: what happened (muted) and the workflow's name (normal text). */
export function workflowRowParts(
	state: WorkflowCallState,
	name: string | undefined,
): { verb: string; title?: string } {
	const title = name?.trim() ? { title: name.trim() } : {}
	switch (state) {
		case 'waiting':
		case 'running':
			return { verb: 'Starting workflow', ...title }
		case 'completed':
			return { verb: 'Ran workflow', ...title }
		case 'declined':
			return { verb: 'Declined workflow', ...title }
		case 'cancelled':
		case 'interrupted':
		case 'skipped':
			return { verb: 'Did not start workflow', ...title }
		default:
			return { verb: 'Couldn’t start workflow', ...title }
	}
}
