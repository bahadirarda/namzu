/**
 * A workflow run as the desktop app reads it: plain data, small enough to ask for every couple of
 * seconds, with nothing the app has to run or parse. The terminal reads the same runs through
 * `WorkflowRunView`; this keeps what a card, a row and a table need and drops the rest (the
 * script's return value, the log lines, whole prompts).
 */

import { WorkflowScriptError, parseWorkflowMeta } from '@namzu/sdk'

import { MAX_WORKFLOW_SCRIPT_CHARS } from '../integrations/workflows/host.js'
import { formatDuration } from '../integrations/workflows/notice.js'
import type { ResumeReview } from '../integrations/workflows/resume.js'
import {
	type WorkflowAgentStatus,
	type WorkflowRunStatus,
	type WorkflowRunView,
	runTokens,
} from '../integrations/workflows/view.js'

/** What a journal that never finished says of its run (see `viewFromJournal`). */
const INTERRUPTED_ERROR = 'The session ended before this workflow finished.'

/** Most agents one run lists. A run with more says how many there are in `agentCount`. */
export const MAX_LISTED_AGENTS = 300

export interface DesktopWorkflowAgent {
	readonly index: number
	readonly label: string
	readonly status: WorkflowAgentStatus
	readonly phase?: number
	readonly startedAt?: number
	readonly finishedAt?: number
	readonly tokens: number
	readonly error?: string
	/** The agent's own conversation, when it has one the agent panel can open. */
	readonly sessionId?: string
	/** It is running and its request cannot leave this computer. */
	readonly waiting?: 'connection'
}

export interface DesktopWorkflowPhase {
	readonly index: number
	readonly title: string
	readonly detail?: string
	readonly done: number
	readonly total: number
	readonly failed: number
	readonly running: number
}

export interface DesktopWorkflowRun {
	readonly runId: string
	readonly name: string
	readonly description: string
	readonly status: WorkflowRunStatus
	readonly startedAt: number
	readonly endedAt?: number
	readonly elapsedMs: number
	readonly tokens: number
	readonly agentCount: number
	readonly error?: string
	readonly pass?: number
	/** A stopped, failed or cut-short run whose saved results a later run can reuse. */
	readonly resumable: boolean
	/** The run was cut short when the app closed; the person is offered to continue it. */
	readonly interrupted?: boolean
	readonly phases: readonly DesktopWorkflowPhase[]
	readonly agents: readonly DesktopWorkflowAgent[]
}

/** The line the conversation shows when a run ends: "Workflow <name> completed · <what> · took 3s". */
export function workflowEndText(
	run: Pick<DesktopWorkflowRun, 'status' | 'description' | 'elapsedMs'>,
): string {
	const word =
		run.status === 'completed' ? 'completed' : run.status === 'failed' ? 'failed' : 'stopped'
	const what = run.description.replace(/\s+/g, ' ').trim()
	const cut = what.length > 90 ? `${what.slice(0, 89)}…` : what
	return `Background workflow ${word}${cut ? ` · ${cut}` : ''} · took ${formatDuration(run.elapsedMs)}`
}

export function projectWorkflowRun(
	view: WorkflowRunView,
	input: {
		/** The agent's conversation id, from the id of its row in the monitor. */
		readonly sessionOf?: (viewId: string) => string | undefined
		/** What the agent's row in the monitor says it waits for. */
		readonly waitingOf?: (viewId: string) => 'connection' | undefined
		readonly interrupted?: boolean
		readonly now?: number
	} = {},
): DesktopWorkflowRun {
	const now = input.now ?? Date.now()
	const agents = view.agents.slice(0, MAX_LISTED_AGENTS).map((agent): DesktopWorkflowAgent => {
		const sessionId = agent.viewId !== undefined ? input.sessionOf?.(agent.viewId) : undefined
		const waiting =
			agent.viewId !== undefined && agent.status === 'running'
				? input.waitingOf?.(agent.viewId)
				: undefined
		return {
			index: agent.index,
			label: agent.label.slice(0, 120),
			status: agent.status,
			...(agent.phaseIndex !== undefined ? { phase: agent.phaseIndex } : {}),
			...(agent.startedAt !== undefined ? { startedAt: agent.startedAt } : {}),
			...(agent.finishedAt !== undefined ? { finishedAt: agent.finishedAt } : {}),
			tokens: agent.tokens,
			...(agent.error ? { error: agent.error.slice(0, 300) } : {}),
			...(sessionId ? { sessionId } : {}),
			...(waiting ? { waiting } : {}),
		}
	})
	const phases = view.phases.map((phase): DesktopWorkflowPhase => {
		const own = view.agents.filter((agent) => agent.phaseIndex === phase.index)
		return {
			index: phase.index,
			title: phase.title,
			...(phase.detail ? { detail: phase.detail.slice(0, 200) } : {}),
			done: own.filter((agent) => agent.status === 'done' || agent.status === 'skipped').length,
			total: own.length,
			failed: own.filter((agent) => agent.status === 'failed').length,
			running: own.filter((agent) => agent.status === 'running').length,
		}
	})
	const ended = view.endedAt
	return {
		runId: view.runId,
		name: view.name,
		description: view.description,
		status: view.status,
		startedAt: view.startedAt,
		...(ended !== undefined ? { endedAt: ended } : {}),
		elapsedMs: Math.max(0, (ended ?? now) - view.startedAt),
		tokens: view.usage?.tokens ?? runTokens(view),
		agentCount: view.agents.length,
		...(view.error ? { error: view.error.slice(0, 300) } : {}),
		...(view.pass !== undefined ? { pass: view.pass } : {}),
		// A saved journal that stops before it finished is a run that died with its app, and so is
		// one the app cut short on its way out and still got the last line of.
		...(input.interrupted || view.cutShort || view.error === INTERRUPTED_ERROR
			? { interrupted: true as const }
			: {}),
		resumable:
			view.status !== 'running' &&
			view.status !== 'completed' &&
			// A live run knows its journal; one read back from the saved journal says so itself.
			(view.journalPath !== undefined ? view.resumable !== 'legacy' : view.resumable === 'yes'),
		phases,
		agents,
	}
}

// ------------------------------------------------------------------------------------- review

/**
 * Most characters of a script the review card carries: the most the tool accepts, so a script that
 * can run is shown whole and approving the card is approving exactly that text.
 */
export const MAX_REVIEW_SCRIPT_CHARS = MAX_WORKFLOW_SCRIPT_CHARS

export interface DesktopWorkflowReview {
	/** The script's own name and purpose, read without running it; absent when it cannot be read. */
	readonly name?: string
	readonly description?: string
	/** Why the name could not be read, in a sentence. */
	readonly unreadable?: string
	readonly phases: readonly { readonly title: string; readonly detail?: string }[]
	/** How many agents it may run at a time and in all. */
	readonly limits: { readonly concurrency: number; readonly agents: number }
	/** The one-line summary the model gave the call, when it differs from the script's purpose. */
	readonly shownAs?: string
	/** The script, whole up to the cap: approving the card is approving exactly this text. */
	readonly script: string
	readonly scriptCut?: true
	/** A call that continues an earlier run says what it reuses. */
	readonly resume?: {
		readonly resumable: boolean
		/** Agents that return their saved results. */
		readonly reused: number
		readonly unfinished: number
		readonly failed: number
		readonly scriptChanged?: boolean
		readonly problems: readonly string[]
	}
}

/**
 * What the review card of a `workflow` call shows: the script's name, purpose and phases read from
 * its `meta` literal (nothing runs), what it may start, and the script itself. The same facts the
 * terminal's review reads; the window never parses JavaScript.
 */
export function buildWorkflowReview(
	input: unknown,
	deps: {
		readonly readScript: (path: string) => string | undefined
		readonly describeResume: (runId: string, script: string | undefined) => ResumeReview
		readonly limits: { readonly maxConcurrency: number; readonly maxAgents: number }
	},
): DesktopWorkflowReview | undefined {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined
	const call = input as Record<string, unknown>
	const script =
		typeof call.script === 'string'
			? call.script
			: typeof call.scriptPath === 'string'
				? deps.readScript(call.scriptPath)
				: undefined
	if (script === undefined) return undefined
	let named: { name?: string; description?: string; unreadable?: string } = {}
	let phases: DesktopWorkflowReview['phases'] = []
	try {
		const meta = parseWorkflowMeta(script)
		named = { name: meta.name, description: meta.description }
		phases = meta.phases.map((phase) => ({
			title: phase.title,
			...(phase.detail ? { detail: phase.detail } : {}),
		}))
	} catch (error) {
		named = {
			unreadable:
				error instanceof WorkflowScriptError ? error.message : 'The script could not be read.',
		}
	}
	const review =
		typeof call.resumeFromRunId === 'string'
			? deps.describeResume(call.resumeFromRunId, script)
			: undefined
	const shownAs =
		typeof call.description === 'string' && call.description.trim() !== named.description
			? call.description.trim().slice(0, 200)
			: undefined
	const cut = script.length > MAX_REVIEW_SCRIPT_CHARS
	return {
		...named,
		phases,
		limits: { concurrency: deps.limits.maxConcurrency, agents: deps.limits.maxAgents },
		...(shownAs ? { shownAs } : {}),
		script: cut ? script.slice(0, MAX_REVIEW_SCRIPT_CHARS) : script,
		...(cut ? { scriptCut: true as const } : {}),
		...(review
			? {
					resume: {
						resumable: review.resumable,
						reused: review.saved,
						unfinished: review.unfinished,
						failed: review.failed,
						...(review.scriptChanged !== undefined ? { scriptChanged: review.scriptChanged } : {}),
						problems: review.problems.slice(0, 4),
					},
				}
			: {}),
	}
}
