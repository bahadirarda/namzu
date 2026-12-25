/**
 * The stop-all chord for background agents (`ctrl+x ctrl+k`), as plain data.
 *
 * The chord works from the composer and from the rail. Nothing running says
 * so; the first press arms a short confirm; the second press inside the
 * window (3 s) stops every background agent still going and says how many.
 *
 * Leaving the terminal stops work too; what it would stop is listed here.
 */

import type { BackgroundJob } from '@namzu/sdk'
import type { SubagentActivity } from '../integrations/subagents/activity.js'
import { type WorkflowRunView, isWorkflowRunAgent } from '../integrations/workflows/view.js'
import { railActionFor } from './AgentExplorer.js'
import { isRunning } from './background-agents.js'
import { jobLabel } from './job-exit-row.js'

/** How long the first press waits for the second. */
export const STOP_ALL_CONFIRM_MS = 3000

/** The agents the chord stops: background agents that have not finished. */
export function stoppableBackgroundAgents(
	agents: readonly SubagentActivity[],
): readonly SubagentActivity[] {
	return agents.filter((agent) => agent.background === true && railActionFor(agent) === 'stop')
}

/** How long the "nothing running" footer notice stays (2 s). */
export const STOP_ALL_NONE_MS = 2000

/**
 * What one press does. `none` and `arm` are footer notices that time out on
 * their own (2 s and 3 s); only
 * `stop` leaves a transcript row.
 */
export type StopAllStep =
	| {
			readonly kind: 'none'
			readonly notice: string
			readonly footerMs: number
	  }
	| { readonly kind: 'arm'; readonly notice: string; readonly footerMs: number }
	| { readonly kind: 'stop'; readonly notice: string }

/** The transcript row after the second press when every stop was confirmed (a red dot). */
export const STOP_ALL_DONE_TEXT = 'All background agents stopped'

/**
 * The transcript row once the stops have answered: it claims only the ones that were confirmed.
 */
export function stopAllRow(requested: number, stopped: number): string {
	if (stopped >= requested) return STOP_ALL_DONE_TEXT
	if (stopped === 0) return 'No background agent was stopped. See /tasks.'
	return `Stopped ${stopped} of ${requested} background agents. See /tasks for the rest.`
}

/** What one press of the chord does, given how many agents could be stopped and whether it is armed. */
export function stopAllStep(running: number, armed: boolean): StopAllStep {
	if (running === 0)
		return {
			kind: 'none',
			notice: 'No background agents running',
			footerMs: STOP_ALL_NONE_MS,
		}
	if (!armed) {
		return {
			kind: 'arm',
			notice: 'Press ctrl+x ctrl+k again to stop background agents',
			footerMs: STOP_ALL_CONFIRM_MS,
		}
	}
	return { kind: 'stop', notice: STOP_ALL_DONE_TEXT }
}

/** What leaving the terminal would stop. */
export interface WorkStoppedByExit {
	/** One line each, naming the piece of work. */
	readonly lines: readonly string[]
	/** How much of it there is by kind, e.g. `1 command and 2 agents`; absent when nothing runs. */
	readonly summary?: string
}

/** Everything running now: commands, monitors, agents and workflow runs. */
export function workStoppedByExit(work: {
	readonly jobs: readonly BackgroundJob[]
	readonly agents: readonly SubagentActivity[]
	readonly workflows: readonly Pick<WorkflowRunView, 'name' | 'status'>[]
	/** The `!` command running now, as the person typed it. */
	readonly shell?: string
}): WorkStoppedByExit {
	const running = work.jobs.filter((job) => job.status === 'running')
	const kinds: readonly (readonly [string, string, readonly string[]])[] = [
		[
			'command',
			'Command',
			[
				...(work.shell !== undefined ? [work.shell] : []),
				...running.filter((job) => job.kind !== 'monitor').map(jobLabel),
			],
		],
		['monitor', 'Monitor', running.filter((job) => job.kind === 'monitor').map(jobLabel)],
		[
			'agent',
			'Agent',
			work.agents
				// A saved row runs nothing, and a workflow's agents are counted as their run.
				.filter((agent) => !agent.replayed && !isWorkflowRunAgent(agent) && isRunning(agent))
				.map((agent) => agent.description),
		],
		[
			'workflow',
			'Workflow',
			work.workflows.filter((run) => run.status === 'running').map((run) => run.name),
		],
	]
	const counted = kinds
		.filter(([, , names]) => names.length > 0)
		.map(([kind, , names]) => `${names.length} ${kind}${names.length === 1 ? '' : 's'}`)
	const last = counted.pop()
	return {
		lines: kinds.flatMap(([, title, names]) =>
			names.map((name) => `${title}: ${name.replace(/\s+/gu, ' ').trim()}`),
		),
		...(last ? { summary: counted.length > 0 ? `${counted.join(', ')} and ${last}` : last } : {}),
	}
}
