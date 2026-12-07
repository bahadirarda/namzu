import type {
	JobView,
	WorkflowAgentView,
	WorkflowPhaseView,
	WorkflowReviewView,
	WorkflowRunView,
} from '../shared/protocol.js'
import { elapsedLabel } from './transcript-layout.js'

/**
 * What a workflow looks like on screen: the words of its review card, its row in the transcript,
 * its card, its rows among the Background tasks and the line when it ends. Pure, so every rule is
 * a test with no window and no clock; the components only draw the answer.
 */

// ------------------------------------------------------------------------------------- review

/** The start card's body, in plain words: what it is called, what it is for, the steps, the limits. */
export interface WorkflowReviewWords {
	name?: string
	description?: string
	steps: { title: string; detail?: string }[]
	limits: string
	where: string
	/** What a continuing call reuses, in a sentence. Absent on a fresh start. */
	resume?: string
	unreadable?: string
	shownAs?: string
}

const plural = (count: number, one: string, many = `${one}s`): string =>
	`${count} ${count === 1 ? one : many}`

export function workflowReviewWords(review: WorkflowReviewView): WorkflowReviewWords {
	const { concurrency, agents } = review.limits
	const limits =
		`Up to ${plural(concurrency, 'agent')} at a time, ${agents} in all. ` +
		'Each agent has the same tools and permissions as a helper you start from a message.'
	const resume = review.resume
		? !review.resume.resumable
			? (review.resume.problems[0] ?? 'This run cannot be continued, so it would start over.')
			: `${
					review.resume.reused === 0
						? 'No finished steps can be reused, so every step runs again.'
						: `About ${plural(review.resume.reused, 'finished step')} reuse their saved results; the rest run again.`
				}${
					review.resume.scriptChanged === true
						? ' The script was edited since it started.'
						: review.resume.scriptChanged === false
							? ' The script is the same as when it started.'
							: ''
				}`
		: undefined
	return {
		...(review.name ? { name: review.name } : {}),
		...(review.description ? { description: review.description } : {}),
		steps: review.phases.map((phase) => ({
			title: phase.title,
			...(phase.detail ? { detail: phase.detail } : {}),
		})),
		limits,
		where: 'It runs in the background, and you can stop it at any time.',
		...(resume ? { resume } : {}),
		...(review.unreadable ? { unreadable: review.unreadable } : {}),
		...(review.shownAs ? { shownAs: review.shownAs } : {}),
	}
}

// -------------------------------------------------------------------------------------- the card

export const isGoing = (run: WorkflowRunView): boolean => run.status === 'running'

/** The run behind a Background tasks row, when the row is one. */
export const runOf = (job: JobView | undefined): WorkflowRunView | undefined =>
	job?.kind === 'workflow' ? job.workflow : undefined

/** "1 agent", "6 agents". */
export const agentsText = (count: number): string => plural(count, 'agent')

/** "47.5K tokens", "198 tokens". */
export function tokensText(tokens: number): string {
	if (!Number.isFinite(tokens) || tokens <= 0) return '0 tokens'
	const text =
		tokens < 1000
			? String(Math.round(tokens))
			: tokens < 10_000
				? `${(tokens / 1000).toFixed(1)}K`
				: tokens < 1_000_000
					? `${Math.round(tokens / 1000)}K`
					: `${(tokens / 1_000_000).toFixed(1)}M`
	return `${text} ${tokens === 1 ? 'token' : 'tokens'}`
}

/** Time so far while it runs; how long it took once it ended. */
export function runTime(run: WorkflowRunView, now: number): string {
	const ms = run.status === 'running' ? Math.max(run.elapsedMs, now - run.startedAt) : run.elapsedMs
	return elapsedLabel(Math.max(0, ms))
}

/** The card's second line: "Workflow · 3 agents · 1m 5s". */
export function runCardLine(run: WorkflowRunView, now: number): string {
	return ['Workflow', agentsText(run.agentCount), runTime(run, now)].join(' · ')
}

/** A word for how an ended run ended, when it was not plainly a success. */
export function runOutcomeWord(run: WorkflowRunView): string | undefined {
	return run.status === 'failed' ? 'Failed' : run.status === 'stopped' ? 'Stopped' : undefined
}

export type DotKind = 'done' | 'running' | 'queued' | 'failed' | 'skipped'

/**
 * One dot per agent in the order the script asked for them. A big run shows its agents as counts
 * instead, which fit however many there are.
 */
export const MAX_DOTS = 40

export interface RunDots {
	kind: 'dots' | 'bar'
	dots: DotKind[]
	done: number
	total: number
}

const dotOf = (agent: WorkflowAgentView): DotKind =>
	agent.status === 'done'
		? 'done'
		: agent.status === 'running'
			? 'running'
			: agent.status === 'failed'
				? 'failed'
				: agent.status === 'skipped'
					? 'skipped'
					: 'queued'

export function runDots(run: WorkflowRunView): RunDots {
	const total = Math.max(run.agentCount, run.agents.length)
	const done = run.agents.filter((agent) => agent.status === 'done').length
	const known = [...run.agents].sort((a, b) => a.index - b.index).map(dotOf)
	// Agents the run has not asked for yet are not drawn; an ended run has asked for all it will.
	return total > MAX_DOTS
		? { kind: 'bar', dots: known, done, total }
		: { kind: 'dots', dots: known, done, total }
}

/** What a screen reader says for the dots. */
export function dotsLabel(run: WorkflowRunView): string {
	const failed = run.agents.filter((agent) => agent.status === 'failed').length
	const done = run.agents.filter((agent) => agent.status === 'done').length
	return `${done} of ${agentsText(Math.max(run.agentCount, run.agents.length))} done${failed ? `, ${failed} failed` : ''}`
}

// ------------------------------------------------------------------------------------ the end

/** The quiet line in the conversation when a run ends. */
export function runEndLine(run: WorkflowRunView): string | undefined {
	if (run.status === 'running') return undefined
	const word =
		run.status === 'completed' ? 'completed' : run.status === 'failed' ? 'failed' : 'stopped'
	const what = run.description.replace(/\s+/g, ' ').trim()
	const cut = what.length > 90 ? `${what.slice(0, 89)}…` : what
	return `Background workflow ${word}${cut ? ` · ${cut}` : ''} · took ${elapsedLabel(run.elapsedMs)}`
}

// ----------------------------------------------------------------------------- Background tasks

/** The row's second line: "3 agents · 47.5K tokens". */
export const runRowLine = (run: WorkflowRunView): string =>
	[agentsText(Math.max(run.agentCount, run.agents.length)), tokensText(run.tokens)].join(' · ')

/** "1/1", "2/5", with the failed ones said when there are any. */
export function phaseCount(phase: WorkflowPhaseView): { text: string; failed: boolean } {
	const base = `${phase.done}/${phase.total}`
	return phase.failed > 0
		? { text: `${base} · ${phase.failed} failed`, failed: true }
		: { text: base, failed: false }
}

export interface PhaseGroup {
	phase: WorkflowPhaseView | undefined
	title: string
	agents: WorkflowAgentView[]
}

/** The run's agents under their phases, phases in order; agents of no phase come last under no heading. */
export function phaseGroups(run: WorkflowRunView): PhaseGroup[] {
	const groups: PhaseGroup[] = []
	for (const phase of [...run.phases].sort((a, b) => a.index - b.index)) {
		const agents = run.agents
			.filter((agent) => agent.phase === phase.index)
			.sort((a, b) => a.index - b.index)
		// A phase the script declared but has not reached yet still shows, with nothing under it.
		groups.push({ phase, title: phase.title, agents })
	}
	const loose = run.agents.filter(
		(agent) =>
			agent.phase === undefined || !run.phases.some((phase) => phase.index === agent.phase),
	)
	if (loose.length > 0) groups.push({ phase: undefined, title: '', agents: loose })
	return groups
}

/** An agent's time: how long it ran, or so far; nothing before it started. */
export function agentTime(agent: WorkflowAgentView, now: number): string | undefined {
	if (agent.startedAt === undefined) return undefined
	return elapsedLabel(Math.max(0, (agent.finishedAt ?? now) - agent.startedAt))
}

/** The Continue offer: a stopped or failed run that can be picked up where it stopped. */
export const canContinue = (run: WorkflowRunView): boolean =>
	run.resumable && (run.status === 'stopped' || run.status === 'failed')

/** What the person sends to pick a run up again; the model resumes it with its saved results. */
export function continueMessage(run: WorkflowRunView): string {
	// The id rides along: the engine tells the model of a cut-short run only once, and the continue call needs it.
	return `Continue the workflow “${run.name}” (run ${run.runId}), reusing what its agents already finished.`
}

/** The line shown once after the app was closed during a run. */
export const interruptedLine = (run: WorkflowRunView): string =>
	`The workflow “${run.name}” was stopped when Namzu closed.`
