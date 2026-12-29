/**
 * What the desktop app is told about a workflow: a run cut down to what a card, a row and a table
 * need, and the review of a start read from the script without running it.
 */
import { describe, expect, it } from 'vitest'
import type { ResumeReview } from '../../integrations/workflows/resume.js'
import type { WorkflowRunView } from '../../integrations/workflows/view.js'
import {
	MAX_LISTED_AGENTS,
	MAX_REVIEW_SCRIPT_CHARS,
	buildWorkflowReview,
	projectWorkflowRun,
	workflowEndText,
} from '../desktop-workflows.js'

const SCRIPT = `export const meta = {
  name: 'audit',
  description: 'Checks every package',
  phases: [{ title: 'Scan', detail: 'one read-only agent per package' }, { title: 'Report' }],
}
await agent({ prompt: 'scan' })
`

const view = (over: Partial<WorkflowRunView> = {}): WorkflowRunView => ({
	runId: 'w1a2b3c4d',
	workflowId: 'wf:w1a2b3c4d',
	groupId: 'wfrun:w1a2b3c4d',
	name: 'audit',
	description: 'Checks every package',
	status: 'completed',
	startedAt: 1000,
	endedAt: 4000,
	phases: [
		{ index: 1, title: 'Scan', declared: true },
		{ index: 2, title: 'Report', declared: true },
	],
	agents: [
		{
			index: 1,
			label: 'scan a',
			phaseIndex: 1,
			status: 'done',
			queuedAt: 1000,
			startedAt: 1100,
			finishedAt: 2000,
			tokens: 30,
			toolCalls: 2,
			viewId: 'row-1',
			resultPreview: 'a long answer the card never needs',
		},
		{
			index: 2,
			label: 'scan b',
			phaseIndex: 1,
			status: 'failed',
			queuedAt: 1000,
			tokens: 5,
			toolCalls: 0,
			error: 'boom',
		},
		{
			index: 3,
			label: 'report',
			phaseIndex: 2,
			status: 'queued',
			queuedAt: 1000,
			tokens: 0,
			toolCalls: 0,
		},
	],
	logs: ['a log line'],
	result: { big: 'value the script returned' },
	...over,
})

describe('a run as the app reads it', () => {
	it('keeps what a card needs and drops the return value, logs and previews', () => {
		const run = projectWorkflowRun(view(), {
			sessionOf: (id) => (id === 'row-1' ? 'child-1' : undefined),
		})
		expect(run).toMatchObject({
			runId: 'w1a2b3c4d',
			name: 'audit',
			status: 'completed',
			elapsedMs: 3000,
			tokens: 35,
			agentCount: 3,
			resumable: false,
		})
		expect(JSON.stringify(run)).not.toContain('value the script returned')
		expect(JSON.stringify(run)).not.toContain('a log line')
		expect(JSON.stringify(run)).not.toContain('a long answer')
		expect(run.agents[0]).toMatchObject({
			index: 1,
			status: 'done',
			sessionId: 'child-1',
			phase: 1,
		})
		expect(run.agents[1]).not.toHaveProperty('sessionId')
	})

	it('says a running agent waits for the network, and says it of no ended one', () => {
		const running = view({ status: 'running' })
		const going = {
			...running,
			agents: running.agents.map((agent) =>
				agent.index === 3 ? { ...agent, status: 'running' as const, viewId: 'row-3' } : agent,
			),
		}
		const run = projectWorkflowRun(going, { waitingOf: () => 'connection' })
		expect(run.agents.map((agent) => agent.waiting)).toEqual([undefined, undefined, 'connection'])
		expect(projectWorkflowRun(going).agents[2]).not.toHaveProperty('waiting')
	})

	it('counts each phase: done, failed and running', () => {
		const run = projectWorkflowRun(view())
		expect(run.phases).toEqual([
			{ index: 1, title: 'Scan', done: 1, total: 2, failed: 1, running: 0 },
			{ index: 2, title: 'Report', done: 0, total: 1, failed: 0, running: 0 },
		])
	})

	it('reads the clock for a run that goes', () => {
		const run = projectWorkflowRun(view({ status: 'running', endedAt: undefined }), { now: 6000 })
		expect(run.elapsedMs).toBe(5000)
		expect(run).not.toHaveProperty('endedAt')
	})

	it('lists a bounded number of agents and still says how many there are', () => {
		const many = view({
			agents: Array.from({ length: MAX_LISTED_AGENTS + 50 }, (_, i) => ({
				index: i + 1,
				label: `a${i}`,
				status: 'done' as const,
				queuedAt: 0,
				tokens: 1,
				toolCalls: 0,
			})),
		})
		const run = projectWorkflowRun(many)
		expect(run.agents).toHaveLength(MAX_LISTED_AGENTS)
		expect(run.agentCount).toBe(MAX_LISTED_AGENTS + 50)
	})

	it('offers a stopped or failed run with a journal to be continued, and marks an interrupted one', () => {
		const stopped = view({ status: 'stopped', journalPath: '/x/journal.jsonl', resumable: 'yes' })
		expect(projectWorkflowRun(stopped).resumable).toBe(true)
		expect(projectWorkflowRun(stopped, { interrupted: true }).interrupted).toBe(true)
		expect(projectWorkflowRun(view({ status: 'stopped' })).resumable).toBe(false)
		// A run read back from the saved journal has no journal path of its own and says so itself.
		expect(projectWorkflowRun(view({ status: 'stopped', resumable: 'yes' })).resumable).toBe(true)
		expect(
			projectWorkflowRun(view({ status: 'stopped', journalPath: '/x', resumable: 'legacy' }))
				.resumable,
		).toBe(false)
		expect(projectWorkflowRun(view({ journalPath: '/x', resumable: 'yes' })).resumable).toBe(false)
	})

	it('words the end line', () => {
		expect(workflowEndText(projectWorkflowRun(view()))).toBe(
			'Background workflow completed · Checks every package · took 3s',
		)
	})
})

describe('the review of a start', () => {
	const deps = {
		readScript: (path: string) => (path === 'saved.js' ? SCRIPT : undefined),
		describeResume: (runId: string): ResumeReview => ({
			runId,
			pass: 2,
			previousFinish: 'unfinished',
			resumable: true,
			legacy: false,
			saved: 3,
			unfinished: 1,
			failed: 0,
			scriptChanged: false,
			problems: [],
		}),
		limits: { maxConcurrency: 16, maxAgents: 1000 },
	}

	it('reads the name, purpose and phases from the script without running it', () => {
		const review = buildWorkflowReview({ script: SCRIPT }, deps)
		expect(review).toMatchObject({
			name: 'audit',
			description: 'Checks every package',
			phases: [{ title: 'Scan', detail: 'one read-only agent per package' }, { title: 'Report' }],
			limits: { concurrency: 16, agents: 1000 },
			script: SCRIPT,
		})
		expect(review).not.toHaveProperty('resume')
	})

	it('reads a saved script by its path, and says what a continued run reuses', () => {
		const review = buildWorkflowReview(
			{ scriptPath: 'saved.js', resumeFromRunId: 'w1a2b3c4d' },
			deps,
		)
		expect(review?.name).toBe('audit')
		expect(review?.resume).toEqual({
			resumable: true,
			reused: 3,
			unfinished: 1,
			failed: 0,
			scriptChanged: false,
			problems: [],
		})
	})

	it('says a script it cannot read, and still shows it', () => {
		const review = buildWorkflowReview({ script: 'const nothing = 1' }, deps)
		expect(review?.unreadable).toBeTruthy()
		expect(review?.script).toBe('const nothing = 1')
		expect(review).not.toHaveProperty('name')
	})

	it('has nothing to show for a call it cannot read a script from', () => {
		expect(buildWorkflowReview({ scriptPath: 'missing.js' }, deps)).toBeUndefined()
		expect(buildWorkflowReview('not an object', deps)).toBeUndefined()
		expect(buildWorkflowReview(null, deps)).toBeUndefined()
	})

	it('names the summary the model gave only when it says more than the purpose', () => {
		expect(
			buildWorkflowReview({ script: SCRIPT, description: 'Checks every package' }, deps),
		).not.toHaveProperty('shownAs')
		expect(
			buildWorkflowReview({ script: SCRIPT, description: 'Audit the packages for me' }, deps)
				?.shownAs,
		).toBe('Audit the packages for me')
	})

	it('cuts a very long script and says so, so what is approved is what is shown', () => {
		const long = `${SCRIPT}\n// ${'x'.repeat(MAX_REVIEW_SCRIPT_CHARS)}`
		const review = buildWorkflowReview({ script: long }, deps)
		expect(review?.script).toHaveLength(MAX_REVIEW_SCRIPT_CHARS)
		expect(review?.scriptCut).toBe(true)
	})
})
