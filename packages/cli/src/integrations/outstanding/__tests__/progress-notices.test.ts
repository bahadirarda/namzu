import { describe, expect, it } from 'vitest'

import { initialRunView, reduceRunView } from '../../workflows/view.js'
import type { JobFact } from '../collect.js'
import {
	PHASE_NOTE_KEY_PREFIX,
	createProgressNotices,
	describePendingWorkflowNotices,
	dropPhaseNotes,
	noticesWakeASession,
} from '../progress-notices.js'

const T0 = 1_000_000

const job = (over: Partial<JobFact> = {}): JobFact => ({
	id: 'b1',
	command: 'npm test',
	status: 'running',
	startedAt: T0,
	alive: true,
	...over,
})

/** A run with one agent per phase index given, each running. */
function runIn(phaseIndexes: readonly number[]) {
	let view = initialRunView({
		runId: 'w12345678',
		name: 'audit',
		description: 'd',
		phases: [{ title: 'Scan' }, { title: 'Fix' }, { title: 'Verify' }],
		at: T0,
	})
	for (const phaseIndex of phaseIndexes) {
		view = reduceRunView(view, {
			type: 'workflow_agent',
			runId: 'w12345678',
			index: phaseIndex,
			label: `agent-${phaseIndex}`,
			phaseIndex,
			phaseTitle: ['', 'Scan', 'Fix', 'Verify'][phaseIndex],
			state: 'progress',
			queuedAt: T0,
			startedAt: T0 + 1_000,
			tokens: 0,
			toolCalls: 0,
			promptPreview: 'p',
		} as never)
	}
	return view
}

const facts = (now: number, over: Partial<Parameters<ReturnType<typeof look>>[0]> = {}) => ({
	now,
	jobs: [],
	agents: [],
	workflows: [],
	...over,
})
const look = () => createProgressNotices().look

const lastLook = new WeakMap<object, number>()
/**
 * Look the way the terminal does, every ten seconds, up to `f.now`: a single
 * leap of minutes would read as a suspended host. Returns everything said on the way.
 */
function steady(notices: ReturnType<typeof createProgressNotices>, f: ReturnType<typeof facts>) {
	const out: ReturnType<typeof notices.look>[number][] = []
	let at = lastLook.get(notices)
	if (at === undefined) at = f.now
	else
		while (at + 10_000 < f.now) {
			at += 10_000
			out.push(...notices.look({ ...f, now: at }))
		}
	lastLook.set(notices, f.now)
	out.push(...notices.look(f))
	return out
}

describe('a workflow phase note', () => {
	it('is written when a run moves to a later phase, and never for the phase it was first seen in', () => {
		const notices = createProgressNotices()
		expect(notices.look(facts(T0, { workflows: [runIn([1])] }))).toEqual([])
		expect(notices.look(facts(T0 + 5_000, { workflows: [runIn([1])] }))).toEqual([])
		const [note, ...rest] = notices.look(facts(T0 + 9_000, { workflows: [runIn([1, 2])] }))
		expect(rest).toEqual([])
		expect(note?.wakes).toBe(false)
		expect(note?.key).toBe(`${PHASE_NOTE_KEY_PREFIX}w12345678:2`)
		expect(note?.text).toContain('Workflow "audit" (w12345678) moved on to phase 2/3 "Fix"')
		expect(note?.text).toContain('not a result')
		// Told once.
		expect(notices.look(facts(T0 + 10_000, { workflows: [runIn([1, 2])] }))).toEqual([])
	})

	it('does not go back when a later phase finishes before an earlier one', () => {
		const notices = createProgressNotices()
		notices.look(facts(T0, { workflows: [runIn([2])] }))
		expect(notices.look(facts(T0 + 1_000, { workflows: [runIn([1])] }))).toEqual([])
	})
})

describe('a quiet background job', () => {
	// Guard test: a silent command used to get a check-in that woke an idle
	// session and told the model to read it, which taught models to poll.
	it('is never announced to the model, however long it stays silent', () => {
		const notices = createProgressNotices()
		const j = job({ lastOutputAt: T0 })
		notices.look(facts(T0, { jobs: [j] }))
		const said = steady(notices, facts(T0 + 6 * 3_600_000, { jobs: [j] }))
		expect(said).toEqual([])
	})

	it('is not announced when its process looks gone either: its exit is what tells the model', () => {
		const notices = createProgressNotices()
		const gone = job({ alive: false })
		notices.look(facts(T0, { jobs: [job()] }))
		expect(notices.look(facts(T0 + 5_000, { jobs: [gone] }))).toEqual([])
		expect(notices.look(facts(T0 + 6_000, { jobs: [gone] }))).toEqual([])
	})
})

describe('the pending messages of a terminal', () => {
	it('wake an idle session for anything but a phase note', () => {
		const pending = new Map<string, string>([[`${PHASE_NOTE_KEY_PREFIX}w1:2`, 'phase']])
		expect(noticesWakeASession(pending)).toBe(false)
		pending.set('w1', 'ended')
		expect(noticesWakeASession(pending)).toBe(true)
	})

	it('drop a run’s phase notes when it ends', () => {
		const pending = new Map<string, string>([
			[`${PHASE_NOTE_KEY_PREFIX}w1:2`, 'a'],
			[`${PHASE_NOTE_KEY_PREFIX}w1:3`, 'b'],
			[`${PHASE_NOTE_KEY_PREFIX}w2:2`, 'c'],
		])
		dropPhaseNotes(pending, 'w1')
		expect([...pending.values()]).toEqual(['c'])
	})

	it('describe ended runs and progress notes under their own headings', () => {
		const text = describePendingWorkflowNotices(
			new Map([
				['w1', 'Workflow "a" (w1) completed.'],
				[`${PHASE_NOTE_KEY_PREFIX}w2:2`, 'moved on'],
			]),
		)
		expect(text).toContain(
			'Workflows that ended since your last turn:\n\nWorkflow "a" (w1) completed.',
		)
		expect(text).toContain('Progress notes on running work since your last turn:\n\nmoved on')
		expect(describePendingWorkflowNotices(new Map())).toBeUndefined()
	})
})
