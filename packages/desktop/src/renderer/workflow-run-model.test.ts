import { describe, expect, it } from 'vitest'
import type { WorkflowAgentView, WorkflowRunView } from '../shared/protocol.js'
import { workflowLaunchOf, workflowRowParts } from './workflow-launch.js'
import {
	MAX_DOTS,
	agentTime,
	canContinue,
	continueMessage,
	dotsLabel,
	phaseCount,
	phaseGroups,
	runCardLine,
	runDots,
	runEndLine,
	runRowLine,
	tokensText,
	workflowReviewWords,
} from './workflow-run-model.js'

const agent = (over: Partial<WorkflowAgentView> & { index: number }): WorkflowAgentView => ({
	label: `agent ${over.index}`,
	status: 'done',
	tokens: 10,
	...over,
})
const run = (over: Partial<WorkflowRunView> = {}): WorkflowRunView => ({
	runId: 'w1a2b3c4d',
	name: 'smoke-test',
	description: 'A small test workflow: one agent, a structured answer',
	status: 'completed',
	startedAt: 1000,
	endedAt: 4000,
	elapsedMs: 3000,
	tokens: 47_510,
	agentCount: 1,
	resumable: false,
	phases: [{ index: 1, title: 'Test', done: 1, total: 1, failed: 0, running: 0 }],
	agents: [agent({ index: 1, phase: 1, startedAt: 1000, finishedAt: 4000, label: 'smoke-check' })],
	...over,
})

describe('the row for a workflow call', () => {
	it('reads the run from the engine label, and nothing from another label', () => {
		expect(
			workflowLaunchOf('Workflow "smoke-test" started in the background as w1a2b3c4d'),
		).toEqual({ name: 'smoke-test', runId: 'w1a2b3c4d' })
		expect(
			workflowLaunchOf('Workflow "smoke-test" started in the background as w1a2b3c4d.'),
		).toEqual({
			name: 'smoke-test',
			runId: 'w1a2b3c4d',
		})
		expect(
			workflowLaunchOf('Workflow "say \\"hi\\"" started in the background as w1a2b3c4d')?.name,
		).toBe('say "hi"')
		expect(workflowLaunchOf('Workflow(smoke test)')).toBeUndefined()
		expect(workflowLaunchOf('Workflow "x" started in the background as w123')).toBeUndefined()
		expect(workflowLaunchOf(undefined)).toBeUndefined()
	})

	it('says what happened in two parts, the name last', () => {
		expect(workflowRowParts('completed', 'smoke-test')).toEqual({
			verb: 'Ran workflow',
			title: 'smoke-test',
		})
		expect(workflowRowParts('running', 'smoke-test').verb).toBe('Starting workflow')
		expect(workflowRowParts('declined', 'smoke-test').verb).toBe('Declined workflow')
		expect(workflowRowParts('failed', undefined)).toEqual({ verb: 'Couldn’t start workflow' })
	})
})

describe('the card', () => {
	it('names agents and time in one line, and says how an unsuccessful run ended nowhere else', () => {
		expect(runCardLine(run(), 9000)).toBe('Workflow · 1 agent · 3s')
		expect(runCardLine(run({ agentCount: 6, elapsedMs: 65_000 }), 9000)).toBe(
			'Workflow · 6 agents · 1m 5s',
		)
		// A run that goes reads the clock, not the time it had when it was last listed.
		expect(runCardLine(run({ status: 'running', elapsedMs: 1000 }), 5000)).toBe(
			'Workflow · 1 agent · 4s',
		)
	})

	it('draws one dot per agent in the order they were asked for, a bar past the limit', () => {
		const dots = runDots(
			run({
				agentCount: 3,
				agents: [
					agent({ index: 3, status: 'queued' }),
					agent({ index: 1, status: 'done' }),
					agent({ index: 2, status: 'running' }),
				],
			}),
		)
		expect(dots).toMatchObject({
			kind: 'dots',
			dots: ['done', 'running', 'queued'],
			done: 1,
			total: 3,
		})
		const many = runDots(
			run({
				agentCount: MAX_DOTS + 1,
				agents: Array.from({ length: MAX_DOTS + 1 }, (_, i) => agent({ index: i + 1 })),
			}),
		)
		expect(many.kind).toBe('bar')
		expect(many.total).toBe(MAX_DOTS + 1)
	})

	it('says the dots in words for a screen reader, failures included', () => {
		expect(
			dotsLabel(
				run({
					agentCount: 3,
					agents: [
						agent({ index: 1 }),
						agent({ index: 2, status: 'failed' }),
						agent({ index: 3, status: 'running' }),
					],
				}),
			),
		).toBe('1 of 3 agents done, 1 failed')
	})

	it('offers Continue only for a stopped or failed run that can be picked up', () => {
		expect(canContinue(run({ status: 'stopped', resumable: true }))).toBe(true)
		expect(canContinue(run({ status: 'failed', resumable: true }))).toBe(true)
		expect(canContinue(run({ status: 'stopped', resumable: false }))).toBe(false)
		expect(canContinue(run({ status: 'completed', resumable: true }))).toBe(false)
		expect(continueMessage(run({ name: 'audit' }))).toContain('“audit”')
		expect(continueMessage(run({ name: 'audit', runId: 'wabcd1234' }))).toContain('wabcd1234')
	})
})

describe('the end line', () => {
	it('is the reference wording: completed, what it was for, how long', () => {
		expect(runEndLine(run())).toBe(
			'Background workflow completed · A small test workflow: one agent, a structured answer · took 3s',
		)
	})

	it('cuts a long purpose, and says failed or stopped', () => {
		const long = runEndLine(run({ description: 'x'.repeat(200), status: 'failed' }))
		expect(long).toMatch(/^Background workflow failed · x{89}… · took 3s$/)
		expect(runEndLine(run({ status: 'stopped', description: '' }))).toBe(
			'Background workflow stopped · took 3s',
		)
	})

	it('is not said while the run goes', () => {
		expect(runEndLine(run({ status: 'running' }))).toBeUndefined()
	})
})

describe('the row among the Background tasks', () => {
	it('says agents and tokens like the reference', () => {
		expect(runRowLine(run())).toBe('1 agent · 48K tokens')
		expect(tokensText(198)).toBe('198 tokens')
		expect(tokensText(47_510)).toBe('48K tokens')
		expect(tokensText(1_500)).toBe('1.5K tokens')
		expect(tokensText(1)).toBe('1 token')
	})

	it('counts each phase and names its failures', () => {
		expect(
			phaseCount({ index: 1, title: 'Test', done: 1, total: 1, failed: 0, running: 0 }),
		).toEqual({
			text: '1/1',
			failed: false,
		})
		expect(
			phaseCount({ index: 1, title: 'Scan', done: 1, total: 3, failed: 1, running: 1 }),
		).toEqual({
			text: '1/3 · 1 failed',
			failed: true,
		})
	})

	it('puts the agents under their phases and the rest last', () => {
		const groups = phaseGroups(
			run({
				phases: [
					{ index: 2, title: 'Merge', done: 0, total: 1, failed: 0, running: 0 },
					{ index: 1, title: 'Scan', done: 2, total: 2, failed: 0, running: 0 },
				],
				agents: [
					agent({ index: 3, phase: 2 }),
					agent({ index: 1, phase: 1 }),
					agent({ index: 2, phase: 1 }),
					agent({ index: 4 }),
				],
			}),
		)
		expect(groups.map((group) => [group.title, group.agents.map((a) => a.index)])).toEqual([
			['Scan', [1, 2]],
			['Merge', [3]],
			['', [4]],
		])
	})

	it('times an agent only once it started', () => {
		expect(agentTime(agent({ index: 1, startedAt: 1000, finishedAt: 4000 }), 9000)).toBe('3s')
		expect(agentTime(agent({ index: 1, startedAt: 1000 }), 6000)).toBe('5s')
		expect(agentTime(agent({ index: 1, status: 'queued' }), 6000)).toBeUndefined()
	})
})

describe('the card before a workflow starts', () => {
	const review = {
		name: 'audit',
		description: 'Checks every package',
		phases: [{ title: 'Scan', detail: 'one read-only agent per package' }, { title: 'Report' }],
		limits: { concurrency: 16, agents: 1000 },
		script: 'export const meta = {}',
	}

	it('says what it is, its steps, its limits and that it runs in the background', () => {
		const words = workflowReviewWords(review)
		expect(words.name).toBe('audit')
		expect(words.steps).toEqual([
			{ title: 'Scan', detail: 'one read-only agent per package' },
			{ title: 'Report' },
		])
		expect(words.limits).toBe(
			'Up to 16 agents at a time, 1000 in all. Each agent has the same tools and permissions as a helper you start from a message.',
		)
		expect(words.where).toContain('background')
		expect(words.resume).toBeUndefined()
	})

	it('uses plain words for a continued run, never a run id or a journal', () => {
		const said = workflowReviewWords({
			...review,
			resume: {
				resumable: true,
				reused: 3,
				unfinished: 1,
				failed: 0,
				scriptChanged: false,
				problems: [],
			},
		}).resume
		expect(said).toBe(
			'About 3 finished steps reuse their saved results; the rest run again. The script is the same as when it started.',
		)
		expect(said).not.toMatch(/journal|pass|run w/i)
		expect(
			workflowReviewWords({
				...review,
				resume: { resumable: false, reused: 0, unfinished: 0, failed: 0, problems: [] },
			}).resume,
		).toContain('start over')
	})
})
